function normalizeSaudiPhoneNumber(value) {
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
  ].some((value) => normalizedReference(value) === expected)) || orders[0] || null;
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
  const seed = pickCustomerSeed(queryOrders, rawQuery);
  const queryPhone = normalizeSaudiPhoneNumber(rawQuery);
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
