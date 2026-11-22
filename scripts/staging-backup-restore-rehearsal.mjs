import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { buildPostRestoreSchemaSql, captureRestoreManifest, compareRestoreManifests } from "./restore-verification.mjs";

const EXPECTED = Object.freeze({
  environment: "staging",
  sourceRef: "vujcasxqmzltfmstijwu",
  sourceHost: "aws-0-ap-northeast-1.pooler.supabase.com",
  sourceUser: "postgres.vujcasxqmzltfmstijwu",
  targetRef: "mmgjclxdzxiwtfdrbdhp",
  targetHost: "aws-0-eu-west-1.pooler.supabase.com",
});

const PRODUCTION_REF = "ebpdlfweiojtqwrragzc";
const POSTGRES_IMAGE = "postgres:17";

function text(value) {
  return String(value || "").trim();
}

function required(env, name) {
  const value = text(env[name]);
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
}

export function validateRestoreEnvironment(env = process.env) {
  if (text(env.RESTORE_REHEARSAL_ALLOW_REMOTE) !== "true") {
    throw new Error("Remote restore rehearsal requires RESTORE_REHEARSAL_ALLOW_REMOTE=true");
  }

  const actual = {
    environment: text(env.RESTORE_REHEARSAL_ENVIRONMENT),
    sourceRef: text(env.RESTORE_REHEARSAL_SOURCE_REF),
    sourceHost: text(env.RESTORE_REHEARSAL_SOURCE_HOST),
    sourceUser: text(env.RESTORE_REHEARSAL_SOURCE_USER),
    targetRef: text(env.RESTORE_REHEARSAL_TARGET_REF),
    targetHost: text(env.RESTORE_REHEARSAL_TARGET_HOST),
    targetUser: text(env.RESTORE_REHEARSAL_TARGET_USER),
  };

  if (Object.values(actual).some((value) => value.includes(PRODUCTION_REF))) {
    throw new Error("Refusing restore rehearsal involving the Production project");
  }
  if (actual.sourceRef === actual.targetRef || actual.sourceUser === actual.targetUser) {
    throw new Error("Restore target must be independent from the Staging source");
  }

  for (const [name, expected] of Object.entries(EXPECTED)) {
    if (actual[name] !== expected) {
      throw new Error(`Refusing unexpected restore ${name}: expected ${expected}`);
    }
  }

  const restoreLabRef = required(env, "SUPABASE_RESTORE_LAB_REF");
  if (!/^[a-z0-9]{20}$/.test(actual.targetRef)) {
    throw new Error("Restore target must be a valid Supabase project ref.");
  }
  if (actual.targetRef !== restoreLabRef) {
    throw new Error("Restore target must match SUPABASE_RESTORE_LAB_REF.");
  }
  if (actual.targetUser !== `postgres.${actual.targetRef}`) {
    throw new Error("Restore target database user must match its project ref.");
  }

  required(env, "RESTORE_REHEARSAL_SOURCE_PASSWORD");
  required(env, "RESTORE_REHEARSAL_TARGET_PASSWORD");
  return actual;
}

export function manifestDigest(entries) {
  const normalized = [...entries]
    .map(({ table, rows }) => ({ table: text(table), rows: String(rows) }))
    .sort((left, right) => left.table.localeCompare(right.table));
  return createHash("sha256").update(JSON.stringify(normalized)).digest("hex");
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function buildAuthPlaceholderSql(authUserIds) {
  const ids = [...new Set(authUserIds.map((value) => text(value).toLowerCase()))].sort();
  if (ids.some((value) => !UUID_PATTERN.test(value))) {
    throw new Error("Refusing an invalid Supabase Auth user id in the restore manifest");
  }

  const values = ids.length
    ? ids.map((id) => `('${id}'::uuid)`).join(",\n    ")
    : "(null::uuid)";
  const filter = ids.length ? "where id is not null" : "where false";

  return `\
begin;
delete from auth.users
where coalesce(raw_app_meta_data ->> 'restore_rehearsal_placeholder', 'false') = 'true';

with restore_ids(id) as (
  values
    ${values}
), sanitized_identities as (
  select id
  from restore_ids
  ${filter}
)
insert into auth.users (
  instance_id,
  id,
  aud,
  role,
  encrypted_password,
  email,
  raw_app_meta_data,
  raw_user_meta_data,
  created_at,
  updated_at
)
select
  '00000000-0000-0000-0000-000000000000'::uuid,
  id,
  'authenticated',
  'authenticated',
  '',
  null,
  '{"provider":"restore_rehearsal","providers":[],"restore_rehearsal_placeholder":true}'::jsonb,
  '{}'::jsonb,
  now(),
  now()
from sanitized_identities
on conflict (id) do nothing;
commit;
`;
}

function runDocker(args, password, { capture = false } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn("docker", ["run", "--rm", "--env", "PGPASSWORD", ...args], {
      env: { ...process.env, PGPASSWORD: password },
      stdio: capture ? ["ignore", "pipe", "pipe"] : ["ignore", "inherit", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk) => { stdout += chunk; });
    child.stderr?.on("data", (chunk) => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) return resolve(stdout);
      reject(new Error(`Dockerized PostgreSQL command failed (${code}): ${stderr.trim().slice(0, 800)}`));
    });
  });
}

function connectionArgs(host, user) {
  return [
    POSTGRES_IMAGE,
    "psql",
    "--host", host,
    "--port", "5432",
    "--username", user,
    "--dbname", "postgres",
    "--no-psqlrc",
    "--set", "ON_ERROR_STOP=1",
  ];
}

// Network-level failures only (the statement never ran or its result was lost); SQL errors are not retried.
export function isTransientConnectionError(error) {
  return /could not receive data from server|Connection timed out|connection refused|server closed the connection unexpectedly|could not connect to server|timeout expired|SSL SYSCALL error/i
    .test(String(error?.message || error || ""));
}

// Retries apply to query() only: reads and idempotent statements (drop schema if exists, the
// post-restore schema step). pg_dump/pg_restore are never retried automatically.
export async function withConnectionRetry(operation, { attempts = 3, delayMs = 5000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) } = {}) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      if (attempt >= attempts || !isTransientConnectionError(error)) throw error;
      await sleep(delayMs * attempt);
    }
  }
}

async function query(target, password, sql) {
  const output = await withConnectionRetry(() => runDocker(
    [...connectionArgs(target.host, target.user), "--tuples-only", "--no-align", "--command", sql],
    password,
    { capture: true }
  ));
  return output.trim();
}

async function databaseManifest(target, password) {
  const rawTables = await query(
    target,
    password,
    "select table_name from information_schema.tables where table_schema = 'public' and table_type = 'BASE TABLE' order by table_name"
  );
  const tables = rawTables ? rawTables.split(/\r?\n/).filter(Boolean) : [];
  const entries = [];
  for (const table of tables) {
    if (!/^[A-Za-z_][A-Za-z0-9_$]*$/.test(table)) {
      throw new Error("Public schema contains a table name that cannot be safely verified");
    }
    const rows = await query(target, password, `select count(*) from public."${table}"`);
    if (!/^\d+$/.test(rows)) throw new Error("Could not verify a public table row count");
    entries.push({ table, rows });
  }

  const withoutRls = Number(await query(
    target,
    password,
    "select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relkind in ('r','p') and not c.relrowsecurity"
  ));
  if (!Number.isInteger(withoutRls)) throw new Error("Could not verify RLS status");
  // Row content, definitions, grants and owners (scripts/restore-verification.mjs); counts stay for evidence.
  const full = await captureRestoreManifest((sql) => query(target, password, sql));
  return { tableCount: entries.length, withoutRls, digest: manifestDigest(entries), full };
}


async function authLinkManifest(target, password) {
  const authUserIdsRaw = await query(
    target,
    password,
    "select distinct auth_user_id::text from public.users where auth_user_id is not null order by 1"
  );
  const authUserIds = authUserIdsRaw ? authUserIdsRaw.split(/\r?\n/).filter(Boolean) : [];
  if (authUserIds.some((value) => !UUID_PATTERN.test(value))) {
    throw new Error("Could not verify Supabase Auth links in public.users");
  }

  const linkedUsers = Number(await query(
    target,
    password,
    "select count(*) from public.users where auth_user_id is not null"
  ));
  const orphanedLinks = Number(await query(
    target,
    password,
    "select count(*) from public.users u left join auth.users a on a.id = u.auth_user_id where u.auth_user_id is not null and a.id is null"
  ));
  if (!Number.isInteger(linkedUsers) || !Number.isInteger(orphanedLinks)) {
    throw new Error("Could not count Supabase Auth links in public.users");
  }
  return { authUserIds, linkedUsers, orphanedLinks };
}

async function sha256(file) {
  return createHash("sha256").update(await readFile(file)).digest("hex");
}

async function main() {
  const target = validateRestoreEnvironment();
  const sourcePassword = required(process.env, "RESTORE_REHEARSAL_SOURCE_PASSWORD");
  const targetPassword = required(process.env, "RESTORE_REHEARSAL_TARGET_PASSWORD");
  const workDir = await mkdtemp(path.join(tmpdir(), "rentit-restore-rehearsal-"));
  const dumpPath = path.join(workDir, "staging-public.dump");
  const authPlaceholderPath = path.join(workDir, "restore-auth-placeholders.sql");
  const startedAt = new Date().toISOString();

  try {
    const source = { host: target.sourceHost, user: target.sourceUser };
    const restoreLab = { host: target.targetHost, user: target.targetUser };
    // Bind the comparison to the backup point: the manifest before and after the dump must agree
    // (the runner is stopped and APP_ENABLED is false during the rehearsal), otherwise abort.
    const sourceManifest = await databaseManifest(source, sourcePassword);
    const sourceAuthLinks = await authLinkManifest(source, sourcePassword);
    if (sourceAuthLinks.orphanedLinks !== 0) {
      throw new Error(`Staging contains orphaned Supabase Auth links: ${sourceAuthLinks.orphanedLinks}`);
    }
    await writeFile(
      authPlaceholderPath,
      buildAuthPlaceholderSql(sourceAuthLinks.authUserIds),
      { mode: 0o600 }
    );

    await runDocker([
      "--volume", `${workDir}:/backup`,
      POSTGRES_IMAGE,
      "pg_dump",
      "--host", target.sourceHost,
      "--port", "5432",
      "--username", target.sourceUser,
      "--dbname", "postgres",
      "--format", "custom",
      "--schema", "public",
      "--no-owner",
      "--file", "/backup/staging-public.dump",
    ], sourcePassword);

    const sourceAfterDump = await databaseManifest(source, sourcePassword);
    if (!compareRestoreManifests(sourceManifest.full, sourceAfterDump.full).equal) {
      throw new Error("Staging changed while the backup was taken; stop writers and repeat the rehearsal");
    }

    await runDocker([
      "--volume", `${workDir}:/backup:ro`,
      POSTGRES_IMAGE,
      "pg_restore",
      "--list",
      "/backup/staging-public.dump",
    ], sourcePassword, { capture: true });

    await runDocker([
      ...connectionArgs(target.targetHost, target.targetUser),
      "--command", "drop schema if exists public cascade",
    ], targetPassword, { capture: true });

    await runDocker([
      "--volume", `${workDir}:/backup:ro`,
      POSTGRES_IMAGE,
      "pg_restore",
      "--host", target.targetHost,
      "--port", "5432",
      "--username", target.targetUser,
      "--dbname", "postgres",
      "--exit-on-error",
      "--no-owner",
      "--section", "pre-data",
      "/backup/staging-public.dump",
    ], targetPassword);

    await runDocker([
      "--volume", `${workDir}:/backup:ro`,
      POSTGRES_IMAGE,
      "pg_restore",
      "--host", target.targetHost,
      "--port", "5432",
      "--username", target.targetUser,
      "--dbname", "postgres",
      "--exit-on-error",
      "--no-owner",
      "--section", "data",
      "/backup/staging-public.dump",
    ], targetPassword);

    await runDocker([
      "--volume", `${workDir}:/backup:ro`,
      ...connectionArgs(target.targetHost, target.targetUser),
      "--file", "/backup/restore-auth-placeholders.sql",
    ], targetPassword, { capture: true });

    await runDocker([
      "--volume", `${workDir}:/backup:ro`,
      POSTGRES_IMAGE,
      "pg_restore",
      "--host", target.targetHost,
      "--port", "5432",
      "--username", target.targetUser,
      "--dbname", "postgres",
      "--exit-on-error",
      "--no-owner",
      "--section", "post-data",
      "/backup/staging-public.dump",
    ], targetPassword);

    await query(restoreLab, targetPassword, buildPostRestoreSchemaSql(sourceManifest.full));
    const restoredManifest = await databaseManifest(restoreLab, targetPassword);
    const ownerMapping = JSON.parse(process.env.RESTORE_OWNER_MAPPING || "{}");
    const comparison = compareRestoreManifests(sourceManifest.full, restoredManifest.full, { ownerMapping });
    const restoredAuthLinks = await authLinkManifest(restoreLab, targetPassword);
    if (sourceManifest.digest !== restoredManifest.digest) {
      throw new Error("Restored table/row manifest does not match the Staging backup");
    }
    if (!comparison.equal) {
      const kinds = [...new Set(comparison.differences.map((difference) => difference.kind))].join(", ");
      throw new Error(`Restored database differs from the backup point (${comparison.differences.length}: ${kinds})`);
    }
    if (restoredManifest.withoutRls !== 0) {
      throw new Error(`Restored public tables without RLS: ${restoredManifest.withoutRls}`);
    }
    if (restoredAuthLinks.linkedUsers !== sourceAuthLinks.linkedUsers) {
      throw new Error("Restored Supabase Auth link count does not match Staging");
    }
    if (restoredAuthLinks.orphanedLinks !== 0) {
      throw new Error(`Restored users contain orphaned Supabase Auth links: ${restoredAuthLinks.orphanedLinks}`);
    }

    const placeholderUsers = Number(await query(
      restoreLab,
      targetPassword,
      "select count(*) from auth.users where coalesce(raw_app_meta_data ->> 'restore_rehearsal_placeholder', 'false') = 'true'"
    ));
    if (!Number.isInteger(placeholderUsers) || placeholderUsers > sourceAuthLinks.authUserIds.length) {
      throw new Error("Could not verify sanitized Supabase Auth placeholders");
    }

    const archive = await stat(dumpPath);
    const evidence = {
      ok: true,
      scope: "public-schema-and-data",
      source: "staging",
      target: "restore-lab",
      startedAt,
      finishedAt: new Date().toISOString(),
      postgresImage: POSTGRES_IMAGE,
      archive: { bytes: archive.size, sha256: await sha256(dumpPath) },
      verification: {
        sourceTableCount: sourceManifest.tableCount,
        restoredTableCount: restoredManifest.tableCount,
        manifestSha256: restoredManifest.digest,
        restoredTablesWithoutRls: restoredManifest.withoutRls,
        definitionDigest: comparison.summary.definitionDigest,
        privilegeDigest: comparison.summary.privilegeDigest,
        contentDefinitionsGrantsOwnersMatchBackupPoint: true,
        ownerMapping,
        sourceLinkedAuthUsers: sourceAuthLinks.linkedUsers,
        restoredLinkedAuthUsers: restoredAuthLinks.linkedUsers,
        restoredOrphanedAuthLinks: restoredAuthLinks.orphanedLinks,
        sanitizedAuthPlaceholders: placeholderUsers,
      },
      authCredentialsIncluded: false,
      storageObjectsIncluded: false,
    };
    process.stdout.write(`${JSON.stringify(evidence, null, 2)}\n`);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    process.stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  });
}
