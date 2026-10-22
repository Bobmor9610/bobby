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
    // Intake notifications commit with fixture creation, before assignment starts.
    // Preserve them while checking that the assignment adds exactly its own rows.
    const orderIds = orders.map((order) => Number(order.id));
    const initialNotifications = await transaction`
      select id from public.notifications where related_order_id in ${transaction(orderIds)}
    `;
    const initialOutbox = await transaction`
      select o.id from public.assignment_push_outbox o
      join public.notifications n on n.id = o.notification_id
      where n.related_order_id in ${transaction(orderIds)}
    `;
    return {
      label, userId: Number(user.id), technicianId: Number(technician.id), orders,
      initialNotificationIds: initialNotifications.map((row) => Number(row.id)),
      initialOutboxIds: initialOutbox.map((row) => Number(row.id)),
    };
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
      type: "assignment",
      action: "auto_assigned_technician",
      source: "phase3_readiness_gate",
      autoAssigned: true,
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
  const notifications = await sql`
    select id
    from public.notifications
    where related_order_id in ${sql(orderIds)}
  `;
  const outbox = await sql`
    select assignment_outbox.id
    from public.assignment_push_outbox assignment_outbox
    join public.notifications notification on notification.id = assignment_outbox.notification_id
    where notification.related_order_id in ${sql(orderIds)}
  `;
  const actual = {
    assignedCount: Number(state.assigned_count),
    orderAuditCount: Number(state.order_audit_count),
    centralAuditCount: Number(audit.count),
    notificationCount: notifications.length - fixture.initialNotificationIds.length,
    outboxCount: outbox.length - fixture.initialOutboxIds.length,
  };
  const notificationIds = new Set(notifications.map((row) => Number(row.id)));
  const outboxIds = new Set(outbox.map((row) => Number(row.id)));
  const intakePreserved = fixture.initialNotificationIds.every((id) => notificationIds.has(id)) &&
    fixture.initialOutboxIds.every((id) => outboxIds.has(id));
  const ok = intakePreserved && Object.values(actual).every((count) => count === expectedAssigned);
  return { ok, ...actual, intakePreserved };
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
    if (fixture.secondaryTechnicianId) {
      await transaction`delete from public.technicians where id = ${fixture.secondaryTechnicianId}`;
    }
    await transaction`delete from public.technicians where id = ${fixture.technicianId}`;
    if (fixture.secondaryUserId) {
      await transaction`delete from public.users where id = ${fixture.secondaryUserId}`;
    }
    await transaction`delete from public.users where id = ${fixture.userId}`;
  });
}

function buildReview(fixture, order = fixture.orders[0]) {
  const reviewFingerprint = JSON.stringify({
    version: 1,
    source: "auto_assignment_review_unmatched_excel_code",
    reviewReason: "unmatched_excel_code",
    matchType: "",
    excelTechnicianCode: "PHASE3-NOT-MAPPED",
  });
  return {
    orderId: Number(order.id),
    requestNumber: order.request_number,
    reviewReason: "unmatched_excel_code",
    reviewFingerprint,
    eventType: "technician_assignment",
    auditEntry: {
      type: "assignment",
      actor: "system",
      source: "auto_assignment_review_unmatched_excel_code",
      autoAssigned: false,
      technicianId: null,
      technicianName: "",
      message: "Synthetic unmatched Excel code review",
      reviewFingerprint,
    },
    metadata: {
      source: "auto_assignment_review_unmatched_excel_code",
      matchType: "",
      excelTechnicianCode: "PHASE3-NOT-MAPPED",
      reviewFingerprint,
    },
  };
}

async function callReviewRpc(fixture, requestId) {
  const rows = await sql.begin(async (transaction) => {
    await transaction`set local role service_role`;
    return transaction`
      select public.apply_auto_assignment_batch(
        '[]'::jsonb,
        ${transaction.json([buildReview(fixture)])}::jsonb,
        ${transaction.json({ id: fixture.userId, name: "Phase 3 Gate", role: "system" })}::jsonb,
        ${transaction.json({ requestId })}::jsonb
      ) as result
    `;
  });
  return rows[0]?.result || {};
}

async function runDuplicateReviewProfile() {
  let fixture;
  try {
    fixture = await createFixture(1, "duplicate-review");
    const responses = await Promise.all(
      Array.from({ length: 4 }, (_, index) => callReviewRpc(fixture, `${fixture.label}:review-${index + 1}`))
    );
    const orderId = Number(fixture.orders[0].id);
    const [order] = await sql`select audit_log_json from public.service_orders where id = ${orderId}`;
    const [central] = await sql`
      select count(*)::int as count from public.audit_logs
      where target_type = 'service_order' and target_id = ${String(orderId)} and action = 'auto_assignment_review'
    `;
    const reviewEntries = (Array.isArray(order.audit_log_json) ? order.audit_log_json : []).filter(
      (entry) => entry?.reviewFingerprint === buildReview(fixture).reviewFingerprint
    );
    const applied = responses.reduce(
      (count, response) => count + (Array.isArray(response.reviews) ? response.reviews.length : 0),
      0
    );
    const duplicateSkips = responses.reduce(
      (count, response) => count + (response.skipped || []).filter((entry) => entry.reason === "duplicate_review").length,
      0
    );
    return {
      profile: "concurrent_duplicate_review",
      ok: applied === 1 && duplicateSkips === 3 && reviewEntries.length === 1 && Number(central.count) === 1,
      applied,
      duplicateSkips,
      orderAuditCount: reviewEntries.length,
      centralAuditCount: Number(central.count),
    };
  } finally {
    await cleanupFixture(fixture);
  }
}

async function addSecondaryTechnician(fixture) {
  const email = `${fixture.label}-manual@example.local`;
  const [created] = await sql.begin(async (transaction) => {
    const [user] = await transaction`
      insert into public.users (name, email, password_hash, role, status)
      values ('Phase 3 Manual Technician', ${email}, 'phase3-test-only', 'technician', 'active') returning id
    `;
    const [technician] = await transaction`
      insert into public.technicians (user_id, name, phone, zone, status)
      values (${user.id}, 'Phase 3 Manual Technician', '0500000002', 'Phase 3', 'available') returning id
    `;
    return [{ userId: Number(user.id), technicianId: Number(technician.id) }];
  });
  fixture.secondaryUserId = created.userId;
  fixture.secondaryTechnicianId = created.technicianId;
}

async function runManualReassignmentBeforeUnassignProfile() {
  let fixture;
  let reader;
  let writer;
  try {
    fixture = await createFixture(1, "stale-unassign");
    await addSecondaryTechnician(fixture);
    const assignment = buildAssignments(fixture)[0];
    await sql.begin(async (transaction) => {
      await transaction`set local role service_role`;
      await transaction`
        select public.apply_auto_assignment_batch(
          ${transaction.json([assignment])}::jsonb, '[]'::jsonb,
          ${transaction.json({ id: fixture.userId, role: "system" })}::jsonb,
          ${transaction.json({ requestId: `${fixture.label}:assign` })}::jsonb
        )
      `;
    });
    reader = await sql.reserve();
    writer = await sql.reserve();
    const [snapshot] = await reader`
      select technician_id, (
        select value from jsonb_array_elements(audit_log_json) with ordinality as entries(value, ordinal)
        where value->>'type' = 'assignment' order by ordinal desc limit 1
      ) as latest_assignment
      from public.service_orders where id = ${Number(fixture.orders[0].id)}
    `;
    const manualEntry = {
      type: "assignment",
      actor: "operations_manager",
      source: "manual",
      autoAssigned: false,
      technicianId: fixture.secondaryTechnicianId,
      technicianName: "Phase 3 Manual Technician",
      message: "Synthetic concurrent manual reassignment",
    };
    await writer`begin`;
    try {
      await writer`set local role service_role`;
      await writer`
        update public.service_orders set technician_id = ${fixture.secondaryTechnicianId},
          audit_log_json = audit_log_json || ${writer.json([manualEntry])}::jsonb, updated_at = now()
        where id = ${Number(fixture.orders[0].id)}
      `;
      await writer`commit`;
    } catch (error) {
      await writer`rollback`;
      throw error;
    }
    await reader`begin`;
    let rows;
    try {
      await reader`set local role service_role`;
      rows = await reader`
        select public.apply_auto_unassignment_batch(
          ${reader.json([{
            orderId: Number(fixture.orders[0].id),
            expectedTechnicianId: Number(snapshot.technician_id),
            expectedLatestAssignmentEntry: snapshot.latest_assignment,
            auditEntry: { type: "assignment", source: "manual", autoAssigned: false, technicianId: null },
          }])}::jsonb,
          ${reader.json({ id: fixture.userId, role: "operations_manager" })}::jsonb,
          ${reader.json({ requestId: `${fixture.label}:unassign` })}::jsonb
        ) as result
      `;
      await reader`commit`;
    } catch (error) {
      await reader`rollback`;
      throw error;
    }
    const [state] = await sql`select technician_id, audit_log_json from public.service_orders where id = ${Number(fixture.orders[0].id)}`;
    const response = rows[0]?.result || {};
    const skipped = (response.skipped || []).filter((entry) => entry.reason === "state_changed_or_not_automatic");
    return {
      profile: "manual_reassignment_before_unassign",
      ok: skipped.length === 1 && Number(state.technician_id) === fixture.secondaryTechnicianId &&
        state.audit_log_json.at(-1)?.source === "manual",
      skipped: skipped.length,
      manualAssignmentPreserved: Number(state.technician_id) === fixture.secondaryTechnicianId,
    };
  } finally {
    reader?.release();
    writer?.release();
    await cleanupFixture(fixture);
  }
}

async function runAssignmentRollbackProfile() {
  let fixture;
  try {
    fixture = await createFixture(2, "transaction-rollback");
    const assignments = buildAssignments(fixture);
    assignments[1] = { ...assignments[1], technicianId: Number.MAX_SAFE_INTEGER };
    let rejected = false;
    try {
      await sql.begin(async (transaction) => {
        await transaction`set local role service_role`;
        await transaction`
          select public.apply_auto_assignment_batch(
            ${transaction.json(assignments)}::jsonb, '[]'::jsonb,
            ${transaction.json({ id: fixture.userId, role: "system" })}::jsonb,
            ${transaction.json({ requestId: `${fixture.label}:rollback` })}::jsonb
          )
        `;
      });
    } catch {
      rejected = true;
    }
    const integrity = await verifyFixture(fixture, 0);
    const [outbox] = await sql`
      select count(*)::int as count from public.assignment_push_outbox
      where request_id = ${`${fixture.label}:rollback`}
    `;
    return {
      profile: "assignment_transaction_rollback",
      ok: rejected && integrity.ok && Number(outbox.count) === 0,
      rejected,
      integrity,
      outboxCount: Number(outbox.count),
    };
  } finally {
    await cleanupFixture(fixture);
  }
}

async function runConcurrentOutboxClaimProfile() {
  let fixture;
  try {
    fixture = await createFixture(1, "outbox-claim");
    const response = await callBatchRpc(fixture, `${fixture.label}:assignment`);
    const outboxId = Number(response.result.assignments?.[0]?.outboxId || 0);
    const claims = await Promise.all(Array.from({ length: 4 }, async () => {
      const leaseToken = crypto.randomUUID();
      const rows = await sql.begin(async (transaction) => {
        await transaction`set local role service_role`;
        return transaction`
          select public.claim_assignment_push_outbox(${outboxId}, ${leaseToken}::uuid, 120) as result
        `;
      });
      return rows[0]?.result || {};
    }));
    const [state] = await sql`select attempt_count from public.assignment_push_outbox where id = ${outboxId}`;
    const claimed = claims.filter((entry) => entry.claimed === true);
    const leased = claims.filter((entry) => entry.reason === "leased");
    return {
      profile: "concurrent_outbox_claim",
      ok: claimed.length === 1 && leased.length === 3 && Number(state.attempt_count) === 1,
      claimed: claimed.length,
      leased: leased.length,
      attemptCount: Number(state.attempt_count),
    };
  } finally {
    await cleanupFixture(fixture);
  }
}

async function runMalformedAssignmentRollbackProfile() {
  let fixture;
  try {
    fixture = await createFixture(2, "malformed-assignment");
    const assignments = buildAssignments(fixture);
    assignments[1] = { ...assignments[1], notification: { ...assignments[1].notification } };
    delete assignments[1].notification.userId;
    let rejected = false;
    try {
      await sql.begin(async (transaction) => {
        await transaction`set local role service_role`;
        await transaction`
          select public.apply_auto_assignment_batch(
            ${transaction.json(assignments)}::jsonb, '[]'::jsonb,
            ${transaction.json({ id: fixture.userId, role: "system" })}::jsonb,
            ${transaction.json({ requestId: `${fixture.label}:malformed` })}::jsonb
          )
        `;
      });
    } catch {
      rejected = true;
    }
    const integrity = await verifyFixture(fixture, 0);
    const [outbox] = await sql`
      select count(*)::int as count from public.assignment_push_outbox
      where request_id = ${`${fixture.label}:malformed`}
    `;
    return {
      profile: "malformed_assignment_rollback",
      ok: rejected && integrity.ok && Number(outbox.count) === 0,
      rejected,
      integrity,
      outboxCount: Number(outbox.count),
    };
  } finally {
    await cleanupFixture(fixture);
  }
}

async function runMalformedReviewRollbackProfile() {
  let fixture;
  try {
    fixture = await createFixture(1, "malformed-review");
    const review = buildReview(fixture);
    delete review.auditEntry.type;
    let rejected = false;
    try {
      await sql.begin(async (transaction) => {
        await transaction`set local role service_role`;
        await transaction`
          select public.apply_auto_assignment_batch(
            '[]'::jsonb, ${transaction.json([review])}::jsonb,
            ${transaction.json({ id: fixture.userId, role: "system" })}::jsonb,
            ${transaction.json({ requestId: `${fixture.label}:malformed` })}::jsonb
          )
        `;
      });
    } catch {
      rejected = true;
    }
    const orderId = Number(fixture.orders[0].id);
    const [order] = await sql`select audit_log_json from public.service_orders where id = ${orderId}`;
    const [central] = await sql`
      select count(*)::int as count from public.audit_logs
      where target_type = 'service_order' and target_id = ${String(orderId)}
    `;
    return {
      profile: "malformed_review_rollback",
      ok: rejected && order.audit_log_json.length === 0 && Number(central.count) === 0,
      rejected,
      orderAuditCount: order.audit_log_json.length,
      centralAuditCount: Number(central.count),
    };
  } finally {
    await cleanupFixture(fixture);
  }
}

async function runNullClaimLeaseProfile() {
  let fixture;
  try {
    fixture = await createFixture(1, "null-claim-lease");
    const response = await callBatchRpc(fixture, `${fixture.label}:assignment`);
    const outboxId = Number(response.result.assignments?.[0]?.outboxId || 0);
    let rejected = false;
    try {
      await sql.begin(async (transaction) => {
        await transaction`set local role service_role`;
        await transaction`select public.claim_assignment_push_outbox(${outboxId}, null::uuid, 120)`;
      });
    } catch {
      rejected = true;
    }
    const [state] = await sql`
      select status, attempt_count, lease_token from public.assignment_push_outbox where id = ${outboxId}
    `;
    return {
      profile: "null_claim_lease_rejected",
      ok: rejected && state.status === "pending" && Number(state.attempt_count) === 0 && state.lease_token === null,
      rejected,
      status: state.status,
      attemptCount: Number(state.attempt_count),
    };
  } finally {
    await cleanupFixture(fixture);
  }
}

async function runMalformedFinishProfile() {
  let fixture;
  try {
    fixture = await createFixture(3, "malformed-finish");
    const response = await callBatchRpc(fixture, `${fixture.label}:assignment`);
    const outboxIds = response.result.assignments.map((entry) => Number(entry.outboxId));
    const leaseTokens = outboxIds.map(() => crypto.randomUUID());
    for (let index = 0; index < outboxIds.length; index += 1) {
      await sql.begin(async (transaction) => {
        await transaction`set local role service_role`;
        await transaction`
          select public.claim_assignment_push_outbox(${outboxIds[index]}, ${leaseTokens[index]}::uuid, 120)
        `;
      });
    }
    const malformedCalls = [
      { outboxId: outboxIds[0], leaseToken: null, outcome: "delivered" },
      { outboxId: outboxIds[1], leaseToken: leaseTokens[1], outcome: null },
      { outboxId: outboxIds[2], leaseToken: leaseTokens[2], outcome: "not_allowed" },
    ];
    const rejected = [];
    for (const call of malformedCalls) {
      try {
        await sql.begin(async (transaction) => {
          await transaction`set local role service_role`;
          await transaction`
            select public.finish_assignment_push_outbox(
              ${call.outboxId}, ${call.leaseToken}::uuid, ${call.outcome}, '{}'::jsonb, '', 60
            )
          `;
        });
        rejected.push(false);
      } catch {
        rejected.push(true);
      }
    }
    const states = await sql`
      select id, status, attempt_count, lease_token from public.assignment_push_outbox
      where id in ${sql(outboxIds)} order by id
    `;
    const unchanged = states.every((state, index) =>
      state.status === "processing" && Number(state.attempt_count) === 1 && state.lease_token === leaseTokens[index]
    );
    return {
      profile: "malformed_finish_rejected",
      ok: rejected.every(Boolean) && unchanged,
      rejectedCount: rejected.filter(Boolean).length,
      unchanged,
      attempts: states.map((state) => Number(state.attempt_count)),
    };
  } finally {
    await cleanupFixture(fixture);
  }
}

async function runDatabaseContractProfile() {
  const functionSignatures = [
    "apply_auto_assignment_batch(jsonb,jsonb,jsonb,jsonb)",
    "apply_auto_unassignment_batch(jsonb,jsonb,jsonb)",
    "list_pending_assignment_push_outbox(integer)",
    "record_assignment_push_enqueued(jsonb)",
    "claim_assignment_push_outbox(bigint,uuid,integer)",
    "finish_assignment_push_outbox(bigint,uuid,text,jsonb,text,integer)",
  ];
  const [table] = await sql`
    select c.relrowsecurity,
      has_table_privilege('anon', 'public.assignment_push_outbox', 'select,insert,update,delete') as anon_privilege,
      has_table_privilege('authenticated', 'public.assignment_push_outbox', 'select,insert,update,delete') as authenticated_privilege
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relname = 'assignment_push_outbox'
  `;
  const functions = await sql`
    select p.oid::regprocedure::text as signature, p.prosecdef,
      exists (
        select 1 from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) acl
        where acl.grantee = 0 and acl.privilege_type = 'EXECUTE'
      ) as public_execute,
      has_function_privilege('anon', p.oid, 'execute') as anon_execute,
      has_function_privilege('authenticated', p.oid, 'execute') as authenticated_execute,
      has_function_privilege('service_role', p.oid, 'execute') as service_execute
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.oid::regprocedure::text = any(${functionSignatures})
  `;
  const indexes = await sql`
    select indexdef from pg_indexes where schemaname = 'public' and tablename = 'assignment_push_outbox'
  `;
  const indexText = indexes.map((entry) => entry.indexdef).join("\n");
  const functionOk = functions.length === functionSignatures.length && functions.every(
    (entry) => entry.prosecdef === false && entry.public_execute === false && entry.anon_execute === false &&
      entry.authenticated_execute === false && entry.service_execute === true
  );
  return {
    profile: "database_contract",
    ok: table?.relrowsecurity === true && table?.anon_privilege === false && table?.authenticated_privilege === false &&
      functionOk && /\(user_id\)/i.test(indexText) && /\(notification_id\)/i.test(indexText),
    rlsEnabled: table?.relrowsecurity === true,
    directClientPrivilegesRevoked: table?.anon_privilege === false && table?.authenticated_privilege === false,
    functionCount: functions.length,
    functionsSecure: functionOk,
    foreignKeysIndexed: /\(user_id\)/i.test(indexText) && /\(notification_id\)/i.test(indexText),
  };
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
      ok: assignments.length === size && assignments.every((entry) =>
        Number(entry.notificationId) > 0 && Number(entry.outboxId) > 0
      ) && skipped.length === 0 && integrity.ok && response.durationMs <= maxBatchDurationMs,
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
    results.push(await runDuplicateReviewProfile());
    results.push(await runManualReassignmentBeforeUnassignProfile());
    results.push(await runAssignmentRollbackProfile());
    results.push(await runConcurrentOutboxClaimProfile());
    results.push(await runMalformedAssignmentRollbackProfile());
    results.push(await runMalformedReviewRollbackProfile());
    results.push(await runNullClaimLeaseProfile());
    results.push(await runMalformedFinishProfile());
    results.push(await runDatabaseContractProfile());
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
