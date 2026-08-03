import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import postgres from "postgres";

const repoRoot = path.resolve(new URL("..", import.meta.url).pathname);
const productionConfig = fs.readFileSync(path.join(repoRoot, "edge-api", "wrangler.toml"), "utf8");
const localDatabaseUrl = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";
const stagingProjectRef = "dfxmvsydcjabmlkzmsru";
const databaseUrl = resolveDatabaseUrl();
const batchSizes = parseBatchSizes(process.env.PHASE3_BATCH_SIZES || "50,100,250,500");
const concurrency = boundedInteger(process.env.PHASE3_CONCURRENCY, 4, 2, 10);
const concurrencyBatchSize = boundedInteger(process.env.PHASE3_CONCURRENCY_BATCH_SIZE, 100, 1, 500);
const maxBatchDurationMs = boundedInteger(process.env.PHASE3_MAX_BATCH_MS, 15_000, 100, 120_000);
const target = validateTarget(databaseUrl);
const sql = postgres(databaseUrl, {
  max: Math.max(6, concurrency + 2),
  idle_timeout: 5,
  connect_timeout: 10,
  prepare: false,
});
const results = [];

function boundedInteger(value, fallback, minimum, maximum) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) return fallback;
  return Math.max(minimum, Math.min(maximum, parsed));
}

function parseBatchSizes(value) {
  const sizes = String(value)
    .split(",")
    .map((entry) => Number(entry.trim()))
    .filter((entry) => Number.isInteger(entry) && entry > 0 && entry <= 500);
  if (!sizes.length) throw new Error("PHASE3_BATCH_SIZES must contain values between 1 and 500");
  return [...new Set(sizes)];
}

function resolveDatabaseUrl() {
  const explicitUrl = String(
    process.env.PHASE3_DATABASE_URL || process.env.SUPABASE_STAGING_DB_URL || ""
  ).trim();
  if (explicitUrl) return explicitUrl;

  const password = String(process.env.PHASE3_DB_PASSWORD || "");
  const hostname = String(process.env.PHASE3_DB_HOST || "").trim();
  const username = String(process.env.PHASE3_DB_USER || "").trim();
  if (!password && !hostname && !username) return localDatabaseUrl;
  if (!password || !hostname || !username) {
    throw new Error(
      "PHASE3_DB_PASSWORD, PHASE3_DB_HOST, and PHASE3_DB_USER are all required for a component-based connection"
    );
  }

  const url = new URL("postgresql://placeholder:placeholder@localhost/postgres");
  url.hostname = hostname;
  url.port = String(process.env.PHASE3_DB_PORT || "5432").trim();
  url.username = username;
  url.password = password;
  url.searchParams.set("sslmode", "require");
  return url.toString();
}

function productionProjectRef() {
  const match = productionConfig.match(/^SUPABASE_URL\s*=\s*"https:\/\/([a-z0-9-]+)\.supabase\.co"/m);
  return match?.[1] || "";
}

function validateTarget(value) {
  const parsed = new URL(value);
  const hostname = parsed.hostname.toLowerCase();
  const local = ["127.0.0.1", "localhost", "::1"].includes(hostname);
  if (local) return { environment: "local", hostname };

  const expectedHost = String(process.env.PHASE3_EXPECTED_DB_HOST || "").trim().toLowerCase();
  const expectedUser = String(process.env.PHASE3_EXPECTED_DB_USER || "").trim();
  const expectedProjectRef = String(process.env.PHASE3_EXPECTED_PROJECT_REF || "").trim().toLowerCase();
  const environment = String(process.env.PHASE3_ENVIRONMENT || "").trim().toLowerCase();
  const explicitlyAllowed = String(process.env.PHASE3_ALLOW_REMOTE || "").toLowerCase() === "true";
  const productionRef = productionProjectRef();
  const targetIdentity = `${parsed.username}@${hostname}`.toLowerCase();

  if (
    !explicitlyAllowed ||
    environment !== "staging" ||
    !expectedHost ||
    hostname !== expectedHost ||
    !expectedUser ||
    parsed.username !== expectedUser ||
    expectedProjectRef !== stagingProjectRef ||
    !targetIdentity.includes(stagingProjectRef)
  ) {
    throw new Error(
      "Remote load tests require explicit Staging approval plus exact host, user, and project-ref matches"
    );
  }
  if (productionRef && targetIdentity.includes(productionRef)) {
    throw new Error("Safety gate refused the production Supabase project");
  }
  return { environment: "staging", hostname, username: parsed.username, projectRef: stagingProjectRef };
}

function createRunLabel(kind) {
  return `phase3-${kind}-${crypto.randomUUID()}`.toLowerCase();
}

async function createFixture(size, kind) {
  const label = createRunLabel(kind);
  const email = `${label}@example.local`;
  const rows = Array.from({ length: size }, (_, index) => ({
    customer_name: `Phase 3 Customer ${index + 1}`,
    request_number: `${label}-${String(index + 1).padStart(4, "0")}`,
    phone: "0500000001",
    address: "Phase 3 synthetic Staging address",
    ac_type: "split",
    status: "pending",
    source: "phase3_readiness_gate",
  }));
  return sql.begin(async (transaction) => {
    const [user] = await transaction`
      insert into public.users (name, email, password_hash, role, status)
      values (${`Phase 3 ${kind}`}, ${email}, 'phase3-test-only', 'technician', 'active')
      returning id
    `;
    const [technician] = await transaction`
      insert into public.technicians (user_id, name, phone, zone, status)
      values (${user.id}, ${`Phase 3 ${kind}`}, '0500000000', 'Phase 3', 'available')
      returning id
    `;
    const orders = await transaction`
      insert into public.service_orders ${transaction(
        rows,
        "customer_name",
        "request_number",
        "phone",
        "address",
        "ac_type",
        "status",
        "source"
      )}
      returning id, request_number
    `;
    return { label, userId: Number(user.id), technicianId: Number(technician.id), orders };
  });
}

function buildAssignments(fixture) {
  return fixture.orders.map((order) => ({
    orderId: Number(order.id),
    requestNumber: order.request_number,
    technicianId: fixture.technicianId,
    technicianName: "Phase 3 Technician",
    source: "readiness_gate",
    eventType: "technician_assignment",
    action: "auto_assigned_technician",
    auditEntry: {
      action: "auto_assigned_technician",
      source: "phase3_readiness_gate",
      technicianId: fixture.technicianId,
    },
    metadata: { executionSource: "phase3_readiness_gate", runLabel: fixture.label },
    notification: {
      userId: fixture.userId,
      title: "Phase 3 assignment test",
      body: `Readiness test for ${order.request_number}`,
      kind: "assignment",
      targetRole: "technician",
    },
  }));
}

async function callBatchRpc(fixture, requestId) {
  const assignments = buildAssignments(fixture);
  const startedAtMs = Date.now();
  const rows = await sql.begin(async (transaction) => {
    await transaction`set local role service_role`;
    return transaction`
      select public.apply_auto_assignment_batch(
        ${transaction.json(assignments)}::jsonb,
        '[]'::jsonb,
        ${transaction.json({
          id: fixture.userId,
          name: "Phase 3 Readiness Gate",
          email: "phase3-gate@example.local",
          role: "system",
        })}::jsonb,
        ${transaction.json({ requestId, ipAddress: "127.0.0.1", userAgent: "phase3-readiness-gate" })}::jsonb
      ) as result
    `;
  });
  return { result: rows[0]?.result || {}, durationMs: Date.now() - startedAtMs };
}

async function verifyFixture(fixture, expectedAssigned) {
  const orderIds = fixture.orders.map((order) => Number(order.id));
  const targetIds = orderIds.map(String);
  const [state] = await sql`
    select
      count(*) filter (where technician_id = ${fixture.technicianId})::int as assigned_count,
      count(*) filter (where jsonb_array_length(audit_log_json) = 1)::int as order_audit_count
    from public.service_orders
    where id in ${sql(orderIds)}
  `;
  const [audit] = await sql`
    select count(*)::int as count
    from public.audit_logs
    where target_type = 'service_order' and target_id in ${sql(targetIds)}
  `;
  const [notifications] = await sql`
    select count(*)::int as count
    from public.notifications
    where related_order_id in ${sql(orderIds)}
  `;
  const actual = {
    assignedCount: Number(state.assigned_count),
    orderAuditCount: Number(state.order_audit_count),
    centralAuditCount: Number(audit.count),
    notificationCount: Number(notifications.count),
  };
  const ok = Object.values(actual).every((count) => count === expectedAssigned);
  return { ok, ...actual };
}

async function cleanupFixture(fixture) {
  if (!fixture) return;
  const orderIds = fixture.orders.map((order) => Number(order.id));
  const targetIds = orderIds.map(String);
  await sql.begin(async (transaction) => {
    await transaction`
      delete from public.audit_logs
      where target_type = 'service_order' and target_id in ${transaction(targetIds)}
    `;
    await transaction`delete from public.service_orders where id in ${transaction(orderIds)}`;
    await transaction`delete from public.technicians where id = ${fixture.technicianId}`;
    await transaction`delete from public.users where id = ${fixture.userId}`;
  });
}

async function runBatchProfile(size) {
  let fixture;
  try {
    fixture = await createFixture(size, `batch-${size}`);
    const response = await callBatchRpc(fixture, `${fixture.label}:single`);
    const assignments = Array.isArray(response.result.assignments) ? response.result.assignments : [];
    const skipped = Array.isArray(response.result.skipped) ? response.result.skipped : [];
    const integrity = await verifyFixture(fixture, size);
    return {
      profile: `batch_${size}`,
      ok: assignments.length === size && skipped.length === 0 && integrity.ok && response.durationMs <= maxBatchDurationMs,
      requested: size,
      applied: assignments.length,
      skipped: skipped.length,
      durationMs: response.durationMs,
      maxDurationMs: maxBatchDurationMs,
      integrity,
    };
  } finally {
    await cleanupFixture(fixture);
  }
}

async function runConcurrencyProfile() {
  let fixture;
  try {
    fixture = await createFixture(concurrencyBatchSize, `concurrency-${concurrency}`);
    const calls = await Promise.all(
      Array.from({ length: concurrency }, (_, index) => callBatchRpc(fixture, `${fixture.label}:concurrent-${index + 1}`))
    );
    const applied = calls.reduce(
      (total, call) => total + (Array.isArray(call.result.assignments) ? call.result.assignments.length : 0),
      0
    );
    const skipped = calls.reduce(
      (total, call) => total + (Array.isArray(call.result.skipped) ? call.result.skipped.length : 0),
      0
    );
    const integrity = await verifyFixture(fixture, concurrencyBatchSize);
    const expectedSkipped = concurrencyBatchSize * (concurrency - 1);
    return {
      profile: "concurrent_duplicate_assignment",
      ok: applied === concurrencyBatchSize && skipped === expectedSkipped && integrity.ok,
      concurrency,
      requestedPerCall: concurrencyBatchSize,
      applied,
      skipped,
      expectedSkipped,
      durationsMs: calls.map((call) => call.durationMs),
      integrity,
    };
  } finally {
    await cleanupFixture(fixture);
  }
}

async function main() {
  try {
    for (const size of batchSizes) {
      results.push(await runBatchProfile(size));
    }
    results.push(await runConcurrencyProfile());
    const ok = results.every((result) => result.ok);
    console.log(JSON.stringify({
      ok,
      target,
      checkedAt: new Date().toISOString(),
      batchSizes,
      concurrency,
      results,
    }, null, 2));
    process.exitCode = ok ? 0 : 1;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch(async (error) => {
  console.error(JSON.stringify({
    ok: false,
    target,
    error: String(error?.message || error || "Assignment readiness gate failed"),
  }, null, 2));
  await sql.end({ timeout: 5 }).catch(() => {});
  process.exit(1);
});
