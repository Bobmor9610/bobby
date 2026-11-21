// Restore verification shared by backup/restore rehearsals. It compares a restored database with the
// manifest captured at the backup point (not with a source that kept changing afterwards):
// row content per table (order-insensitive digest of every row's text form), sequence state, the
// definitions of policies (USING/WITH CHECK), constraints (full FK definition incl. actions),
// indexes and triggers, function bodies and security settings, effective grants with grant options
// on relations, functions and the schema, and owners through an explicit owner mapping.
// Output holds names, counts and digests only: no row values or secrets.
import { createHash } from "node:crypto";

export const TABLE_LIST_SQL = `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind in ('r', 'p') order by 1`;

export function tableContentSql(table) {
  if (!/^[A-Za-z_][A-Za-z0-9_$]*$/.test(table)) throw new Error("Unsafe table name in restore verification");
  return `select count(*) || ' ' || coalesce(md5(string_agg(h, '' order by h)), '') from (select md5(t::text) as h from public."${table}" t) rows`;
}

export const SEQUENCE_STATE_SQL = `select coalesce(string_agg(s.sequencename || ':' || coalesce(s.last_value::text, 'null'), ',' order by s.sequencename), '')
from pg_sequences s where s.schemaname = 'public'`;

// One line per object; owners are emitted as OWNER:<role> so they can be mapped explicitly.
export const DEFINITION_MANIFEST_SQL = `select line from (
  select 'policy|' || tablename || '|' || policyname || '|' || permissive || '|' || cmd || '|' || array_to_string(roles, ',')
    || '|using=' || coalesce(qual, '') || '|check=' || coalesce(with_check, '') as line
  from pg_policies where schemaname = 'public'
  union all
  select 'constraint|' || conrelid::regclass::text || '|' || conname || '|' || pg_get_constraintdef(oid) || '|validated=' || convalidated || '|deferrable=' || condeferrable
  from pg_constraint where connamespace = 'public'::regnamespace
  union all
  select 'index|' || tablename || '|' || indexname || '|' || indexdef from pg_indexes where schemaname = 'public'
  union all
  select 'trigger|' || tgrelid::regclass::text || '|' || tgname || '|' || pg_get_triggerdef(t.oid) || '|enabled=' || tgenabled::text
  from pg_trigger t join pg_class c on c.oid = t.tgrelid where c.relnamespace = 'public'::regnamespace and not t.tgisinternal
  union all
  select 'relation|' || c.relname || '|kind=' || c.relkind::text || '|rls=' || c.relrowsecurity || '|force=' || c.relforcerowsecurity || '|OWNER:' || pg_get_userbyid(c.relowner)
  from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'S')
  union all
  select 'function|' || p.oid::regprocedure::text || '|body=' || md5(p.prosrc) || '|secdef=' || p.prosecdef || '|config=' || coalesce(array_to_string(p.proconfig, ','), '')
    || '|volatile=' || p.provolatile::text || '|OWNER:' || pg_get_userbyid(p.proowner)
  from pg_proc p where p.pronamespace = 'public'::regnamespace
  union all
  select 'schema|public|OWNER:' || pg_get_userbyid(nspowner) from pg_namespace where nspname = 'public'
) lines order by line`;

// Effective privileges: NULL ACLs expand to PostgreSQL defaults, grant options are kept, and
// grants to the object owner itself are left to the owner comparison.
export const PRIVILEGE_LINES_SQL = `select line from (
  select 'rel|' || c.relname || '|' || coalesce(r.rolname, 'PUBLIC') || '|' || a.privilege_type || '|grantable=' || a.is_grantable as line
  from pg_class c cross join lateral aclexplode(coalesce(c.relacl, acldefault(case when c.relkind = 'S' then 's'::"char" else 'r'::"char" end, c.relowner))) a
  left join pg_roles r on r.oid = a.grantee
  where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'S') and a.grantee <> c.relowner
  union all
  select 'fn|' || p.oid::regprocedure::text || '|' || coalesce(r.rolname, 'PUBLIC') || '|' || a.privilege_type || '|grantable=' || a.is_grantable
  from pg_proc p cross join lateral aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
  left join pg_roles r on r.oid = a.grantee
  where p.pronamespace = 'public'::regnamespace and a.grantee <> p.proowner
  union all
  select 'schema|public|' || coalesce(r.rolname, 'PUBLIC') || '|' || a.privilege_type || '|grantable=' || a.is_grantable
  from pg_namespace n cross join lateral aclexplode(coalesce(n.nspacl, acldefault('n', n.nspowner))) a
  left join pg_roles r on r.oid = a.grantee
  where n.nspname = 'public' and a.grantee <> n.nspowner
) lines order by line`;

export function mapOwners(lines, ownerMapping = {}) {
  return lines.map((line) => line.replace(/OWNER:([A-Za-z0-9_]+)/g, (_, owner) => `OWNER:${ownerMapping[owner] || owner}`));
}

const digest = (lines) => createHash("sha256").update(lines.join("\n")).digest("hex");

export async function captureRestoreManifest(query) {
  const tables = (await query(TABLE_LIST_SQL)).split("\n").filter(Boolean);
  const content = {};
  for (const table of tables) content[table] = (await query(tableContentSql(table))).trim();
  const definitions = (await query(DEFINITION_MANIFEST_SQL)).split("\n").filter(Boolean);
  const privileges = (await query(PRIVILEGE_LINES_SQL)).split("\n").filter(Boolean);
  const sequences = (await query(SEQUENCE_STATE_SQL)).trim();
  return { tables: content, sequences, definitions, privileges };
}

// ownerMapping translates owners of the backup point to the owners expected after restore
// (for example when restoring with --no-owner as another role). Anything unmapped must match.
// definitionEquivalences: reviewed pairs of exact definition lines that differ only textually after a
// dump/restore round trip (for example pg_dump re-parsing nested AND into a flat AND). Each pair must
// be listed explicitly; nothing is normalised implicitly.
export const RESTORE_DEFINITION_EQUIVALENCES = Object.freeze([
  {
    reason: "pg_dump re-parses ((a AND b) AND c) as (a AND b AND c); same expression tree semantics",
    source: "constraint|project_planning_profiles|project_planning_profiles_weekdays_valid|CHECK ((((cardinality(working_iso_weekdays) >= 1) AND (cardinality(working_iso_weekdays) <= 7)) AND (working_iso_weekdays <@ ARRAY[(1)::smallint, (2)::smallint, (3)::smallint, (4)::smallint, (5)::smallint, (6)::smallint, (7)::smallint])))|validated=true|deferrable=false",
    restored: "constraint|project_planning_profiles|project_planning_profiles_weekdays_valid|CHECK (((cardinality(working_iso_weekdays) >= 1) AND (cardinality(working_iso_weekdays) <= 7) AND (working_iso_weekdays <@ ARRAY[(1)::smallint, (2)::smallint, (3)::smallint, (4)::smallint, (5)::smallint, (6)::smallint, (7)::smallint])))|validated=true|deferrable=false",
  },
]);

// Statements that return the recreated public schema to its standard owner and PUBLIC usage after a
// --no-owner restore (pg_restore recreates it owned by the restoring role with a default ACL).
export const POST_RESTORE_SCHEMA_SQL = "alter schema public owner to pg_database_owner; grant usage on schema public to public;";

// Mirrors the backup point instead of assuming Supabase defaults: the public schema owner and whether
// PUBLIC has USAGE come from the source manifest, so the restore never grants more than the source had.
export function buildPostRestoreSchemaSql(sourceManifest) {
  const prefix = "schema|public|OWNER:";
  const ownerLine = (sourceManifest?.definitions || []).find((line) => line.startsWith(prefix));
  if (!ownerLine) throw new Error("Source manifest has no public schema owner");
  const owner = ownerLine.slice(prefix.length);
  if (!/^[a-z_][a-z0-9_]*$/.test(owner)) throw new Error("Refusing an unexpected public schema owner name");
  const publicUsage = (sourceManifest?.privileges || []).some((line) => line.startsWith("schema|public|PUBLIC|USAGE|"));
  return `alter schema public owner to ${owner}; ${publicUsage ? "grant usage on schema public to public" : "revoke usage on schema public from public"};`;
}

export function compareRestoreManifests(source, restored, { ownerMapping = {}, definitionEquivalences = RESTORE_DEFINITION_EQUIVALENCES } = {}) {
  const differences = [];
  const tables = new Set([...Object.keys(source.tables), ...Object.keys(restored.tables)]);
  for (const table of [...tables].sort()) {
    if (source.tables[table] !== restored.tables[table]) differences.push({ kind: "table-content", object: table });
  }
  if (source.sequences !== restored.sequences) differences.push({ kind: "sequences", object: "public" });
  const diffLines = (kind, expected, actual) => {
    const want = new Set(expected); const have = new Set(actual);
    for (const line of want) if (!have.has(line)) differences.push({ kind, object: line.split("|").slice(0, 3).join("|"), change: "missing-or-changed" });
    for (const line of have) if (!want.has(line)) differences.push({ kind, object: line.split("|").slice(0, 3).join("|"), change: "unexpected" });
  };
  const equivalent = new Map(definitionEquivalences.map(({ source: from, restored: to }) => [from, to]));
  diffLines("definition", mapOwners(source.definitions, ownerMapping).map((line) => equivalent.get(line) || line), restored.definitions);
  diffLines("privilege", source.privileges, restored.privileges);
  return {
    equal: differences.length === 0,
    differences,
    summary: {
      tables: tables.size,
      definitionDigest: digest(restored.definitions),
      privilegeDigest: digest(restored.privileges),
    },
  };
}

// Storage: objects are compared by key, byte length, SHA-256 and content type, and every object the
// database references (with its access scope, e.g. evidence visibility and project) must resolve.
export const STORAGE_REFERENCES_SQL = `select line from (
  select 'project-evidence|' || object_key || '|project=' || project_id || '|visibility=' || visibility || '|sha256=' || coalesce(content_sha256, '') as line
  from public.project_execution_evidence where object_key is not null
  union all
  select 'customer-submission-file|' || f.object_key || '|project=' || s.project_id || '|customer=' || s.customer_user_id as line
  from public.project_customer_submission_files f join public.project_customer_submissions s on s.id = f.submission_id
) lines order by line`;

export function compareStorageManifests(source, restored) {
  const differences = [];
  for (const [key, object] of Object.entries(source.objects)) {
    const copy = restored.objects[key];
    if (!copy) { differences.push({ kind: "object", object: key, change: "missing" }); continue; }
    for (const field of ["size", "sha256", "contentType"]) {
      if (String(copy[field]) !== String(object[field])) differences.push({ kind: "object", object: key, change: field });
    }
  }
  for (const key of Object.keys(restored.objects)) {
    if (!source.objects[key]) differences.push({ kind: "object", object: key, change: "unexpected" });
  }
  const want = new Set(source.references); const have = new Set(restored.references);
  for (const line of want) if (!have.has(line)) differences.push({ kind: "reference", object: line.split("|").slice(0, 2).join("|"), change: "missing-or-changed" });
  for (const line of have) if (!want.has(line)) differences.push({ kind: "reference", object: line.split("|").slice(0, 2).join("|"), change: "unexpected" });
  for (const line of restored.references) {
    const key = line.split("|")[1];
    if (!restored.objects[key]) differences.push({ kind: "reference", object: key, change: "dangling" });
  }
  return { equal: differences.length === 0, differences };
}
