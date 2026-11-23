import process from "node:process";

const mode = process.argv[2];
if (!new Set(["provision", "make-overdue", "verify-cleanup"]).has(mode)) {
  throw new Error("mode must be provision, make-overdue or verify-cleanup");
}

const ref = process.env.STAGING_SUPABASE_REF;
const key = process.env.SUPABASE_STAGING_SECRET_KEY;
const email = String(process.env.E2E_TECHNICIAN_MANAGER_EMAIL || "").trim().toLowerCase();
if (ref !== "vujcasxqmzltfmstijwu" || !key || !/^e2e\.technician-manager@staging\.kumeelalnahab\.com$/.test(email)) {
  throw new Error("Refusing non-Staging or non-synthetic fixture inputs");
}

const base = `https://${ref}.supabase.co/rest/v1`;
const marker = "E2E-ANDROID-OVERDUE-CLOSURE";
const otpMarker = "E2E-ANDROID-OTP-CLOSURE";
const headers = { apikey: key, authorization: `Bearer ${key}`, "content-type": "application/json" };
async function rest(method, path, body, extra = {}) {
  const response = await fetch(`${base}/${path}`, {
    method,
    headers: { ...headers, ...extra },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let parsed = null;
  try { parsed = JSON.parse(text); } catch { /* empty */ }
  if (!response.ok) throw new Error(`Staging fixture ${method} failed with HTTP ${response.status}`);
  return parsed;
}

const rows = await rest("GET", `service_orders?request_number=eq.${marker}&select=id,status,technician_id&limit=1`);
const otpRows = await rest("GET", `service_orders?request_number=eq.${otpMarker}&select=id,status,technician_id&limit=1`);
if (mode === "verify-cleanup") {
  const row = rows?.[0];
  if (!row) throw new Error("Synthetic closure fixture is missing");
  if (row.status !== "completed") throw new Error(`Synthetic closure fixture was not completed: ${row.status}`);
  await rest("DELETE", `assignment_push_outbox?order_id=eq.${row.id}`);
  await rest("DELETE", `audit_logs?target_id=eq.${row.id}`);
  await rest("DELETE", `service_orders?id=eq.${row.id}`);
  const otpRow = otpRows?.[0];
  if (otpRow) {
    await rest("DELETE", `assignment_push_outbox?order_id=eq.${otpRow.id}`);
    await rest("DELETE", `audit_logs?target_id=eq.${otpRow.id}`);
    await rest("DELETE", `service_orders?id=eq.${otpRow.id}`);
  }
  console.log(JSON.stringify({ mode, fixtureFound: true, completed: true, otpFixtureFound: Boolean(otpRow), cleanup: true }));
  process.exit(0);
}

const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Riyadh" }).format(new Date());
const yesterdayDate = new Date(today + "T00:00:00Z");
yesterdayDate.setUTCDate(yesterdayDate.getUTCDate() - 1);
const yesterday = yesterdayDate.toISOString().slice(0, 10);
if (mode === "make-overdue") {
  const row = rows?.[0];
  if (!row) throw new Error("Synthetic closure fixture is missing");
  await rest("PATCH", `service_orders?id=eq.${row.id}`, { scheduled_date: yesterday, preferred_date: yesterday });
  console.log(JSON.stringify({ mode, fixtureFound: true, scheduled: "past" }));
  process.exit(0);
}

const users = await rest("GET", `users?email=eq.${encodeURIComponent(email)}&select=id&limit=1`);
const userId = Number(users?.[0]?.id || 0);
if (!userId) throw new Error("Synthetic technician user is missing after seed");
const technicians = await rest("GET", `technicians?user_id=eq.${userId}&select=id&limit=1`);
const technicianId = Number(technicians?.[0]?.id || 0);
if (!technicianId) throw new Error("Synthetic technician manager row is missing after seed");
const operationsUsers = await rest("GET", "users?role=eq.operations_manager&status=eq.active&select=id&limit=1");
const operationsActorId = Number(operationsUsers?.[0]?.id || 0);
if (!operationsActorId) throw new Error("No active Staging operations actor is available for assignment");

const created = rows?.length ? rows : await rest("POST", "service_orders?select=id,status,technician_id", {
  request_number: marker,
  customer_name: "[E2E] Android overdue closure",
  phone: "0500000099",
  address: "Synthetic Staging fixture",
  address_text: "Synthetic Staging fixture",
  city: "Riyadh",
  district: "E2E",
  ac_type: "split",
  ac_count: 1,
  service_category: "split_installation",
  status: "scheduled",
  scheduled_date: today,
  preferred_date: today,
  source: "e2e_staging",
  closure_policy: "internal_direct",
  created_by_user_id: userId,
  notes: "Synthetic fixture; remove after Android closure verification",
}, { prefer: "return=representation" });
if (!created?.[0]?.id) throw new Error("Synthetic fixture insert returned no id");
if (rows?.length) {
  await rest("PATCH", `service_orders?id=eq.${created[0].id}`, {
    status: "scheduled", scheduled_date: today, preferred_date: today, closure_policy: "internal_direct",
  });
}
const observed = (await rest("GET", `service_orders?id=eq.${created[0].id}&select=technician_id&limit=1`))?.[0];
const currentTechnicianId = Number(observed?.technician_id || 0) || null;
if (currentTechnicianId !== technicianId) {
  const assignment = await rest("POST", "rpc/apply_manual_order_assignment", {
    p_order_id: created[0].id,
    p_expected_technician_id: currentTechnicianId,
    p_technician_id: technicianId,
    p_audit_entry: { type: "assignment", source: "manual", reason: "Synthetic Android closure verification" },
    p_actor: { id: operationsActorId, role: "operations_manager" },
    p_request_context: {},
    p_notifications: [],
  });
  if (assignment?.outcome !== "updated") throw new Error("Synthetic fixture assignment was not applied");
}
const otpCreated = otpRows?.length ? otpRows : await rest("POST", "service_orders?select=id,status,technician_id", {
  request_number: otpMarker,
  customer_name: "[E2E] Android OTP closure",
  phone: "0500000098",
  address: "Synthetic Staging fixture",
  address_text: "Synthetic Staging fixture",
  city: "Riyadh",
  district: "E2E",
  ac_type: "split",
  ac_count: 1,
  service_category: "split_installation",
  status: "scheduled",
  scheduled_date: today,
  preferred_date: today,
  source: "e2e_staging",
  closure_policy: "provider_otp",
  zamil_closure_status: "requested",
  created_by_user_id: userId,
  notes: "Synthetic fixture for Android OTP input verification; remove after test",
}, { prefer: "return=representation" });
if (!otpCreated?.[0]?.id) throw new Error("Synthetic OTP fixture insert returned no id");
if (otpRows?.length) {
  await rest("PATCH", `service_orders?id=eq.${otpCreated[0].id}`, {
    status: "scheduled", scheduled_date: today, preferred_date: today,
    closure_policy: "provider_otp", zamil_closure_status: "requested",
  });
}
const otpObserved = (await rest("GET", `service_orders?id=eq.${otpCreated[0].id}&select=technician_id&limit=1`))?.[0];
const otpTechnicianId = Number(otpObserved?.technician_id || 0) || null;
if (otpTechnicianId !== technicianId) {
  const assignment = await rest("POST", "rpc/apply_manual_order_assignment", {
    p_order_id: otpCreated[0].id,
    p_expected_technician_id: otpTechnicianId,
    p_technician_id: technicianId,
    p_audit_entry: { type: "assignment", source: "manual", reason: "Synthetic Android OTP verification" },
    p_actor: { id: operationsActorId, role: "operations_manager" },
    p_request_context: {},
    p_notifications: [],
  });
  if (assignment?.outcome !== "updated") throw new Error("Synthetic OTP fixture assignment was not applied");
}
console.log(JSON.stringify({ mode, fixtureCreated: true, otpFixtureCreated: true, status: created[0].status, scheduled: "today", marker, otpMarker }));
