export function normalizeSaudiPhoneNumber(value) {
  const digits = String(value || "")
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/[۰-۹]/g, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/\D/g, "")
    .replace(/^00/, "");
  if (!digits) return "";
  if (digits.startsWith("966")) return `0${digits.slice(3).replace(/^0/, "")}`;
  if (digits.startsWith("5") && digits.length === 9) return `0${digits}`;
  if (digits.startsWith("0")) return digits;
  return digits.length === 9 ? `0${digits}` : digits;
}

export function customerPhoneCandidates(value) {
  const normalized = normalizeSaudiPhoneNumber(value);
  if (!/^05\d{8}$/.test(normalized)) return [];
  const national = normalized.slice(1);
  return [normalized, national, `966${national}`, `+966${national}`];
}

export function buildCustomerOrderSearch(value) {
  const text = String(value || "")
    .trim()
    .replace(/[,*()]/g, " ")
    .replace(/\s+/g, " ")
    .slice(0, 80);
  if (!text) return { or: "", phoneCandidates: [] };

  const escaped = text.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
  const pattern = `*${escaped}*`;
  const phoneCandidates = customerPhoneCandidates(text);
  const clauses = [
    "request_number",
    "external_order_id",
    "external_work_order_id",
    "customer_name",
    "notes",
  ].map((column) => `${column}.ilike.${pattern}`);

  for (const column of ["phone", "secondary_phone", "whatsapp_phone"]) {
    for (const phone of phoneCandidates) clauses.push(`${column}.eq.${phone}`);
  }

  return { or: `(${clauses.join(",")})`, phoneCandidates };
}

function latestFirst(left = {}, right = {}) {
  return String(right.updatedAt || right.createdAt || "").localeCompare(
    String(left.updatedAt || left.createdAt || "")
  );
}

function uniqueOrders(orders = []) {
  const seen = new Set();
  return orders.filter((order) => {
    const key = String(order?.id || order?.numericId || order?.requestNumber || "").trim();
    if (!key || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function normalizedReference(value) {
  return String(value || '').trim().toLowerCase();
}

function pickCustomerSeed(orders = [], query = '') {
  const expected = normalizedReference(query);
  return orders.find((order) => [
    order.requestNumber,
    order.soId,
    order.woId,
    order.externalOrderId,
    order.externalWorkOrderId,
  ].some((value) => normalizedReference(value) === expected)) || null;
}

export async function buildCustomerFile({
  query,
  findOrdersByQuery,
  findOrdersByPhone,
  findComplaintsByPhone,
} = {}) {
  const rawQuery = String(query || "").trim();
  if (!rawQuery) throw new Error("Customer query is required");

  const queryOrders = uniqueOrders(await findOrdersByQuery(rawQuery)).sort(latestFirst);
  const queryPhone = normalizeSaudiPhoneNumber(rawQuery);
  const isPhoneQuery = customerPhoneCandidates(rawQuery).length > 0;
  // An exact order reference wins. Otherwise a mobile-number search opens that
  // number's file: the reference/name substring matches may belong to another
  // customer whose reference merely contains the same digits.
  const seed =
    pickCustomerSeed(queryOrders, rawQuery) ||
    (isPhoneQuery ? null : queryOrders[0] || null);
  const resolvedPhone = normalizeSaudiPhoneNumber(
    seed?.phone || seed?.whatsappPhone || seed?.secondaryPhone || queryPhone
  );

  // A name or order-reference search identifies one customer first. The file is
  // then rebuilt from that customer's phone, so similarly named customers never
  // leak into the same visual context.
  const orders = resolvedPhone
    ? uniqueOrders(await findOrdersByPhone(resolvedPhone)).sort(latestFirst)
    : [];
  const complaints = resolvedPhone
    ? (await findComplaintsByPhone(resolvedPhone)).slice(0, 25)
    : [];
  const profileSeed = orders[0] || seed;

  return {
    phone: resolvedPhone || queryPhone,
    query: rawQuery,
    exists: Boolean(profileSeed),
    profile: profileSeed
      ? {
          customerName: profileSeed.customerName || "",
          city: profileSeed.city || "",
          district: profileSeed.district || "",
          addressText: profileSeed.addressText || profileSeed.address || "",
          email: profileSeed.email || "",
        }
      : null,
    orders: orders.slice(0, 25),
    complaints,
    openComplaints: complaints.filter(
      (complaint) => complaint.complaintStage !== "closed" && complaint.complaintStatus !== "closed"
    ).length,
    totalOrders: orders.length,
    totalComplaints: complaints.length,
  };
}
