function clean(value) {
  return String(value ?? "").trim();
}

function normalizeDate(value) {
  if (!value) return "";
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  return clean(value).slice(0, 10);
}

function canonicalJson(value) {
  if (Array.isArray(value)) return value.map(canonicalJson);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, canonicalJson(value[key])]),
    );
  }
  return value ?? null;
}

export function resolveZamilSyncMode({
  requestedMode = "",
  trigger = "automatic",
  latestFullStartedAt = "",
  nowMs = Date.now(),
  fullSyncIntervalHours = 24,
} = {}) {
  const requested = clean(requestedMode).toLowerCase();
  if (requested === "smart" || requested === "full") return requested;

  // An operator refresh is intentionally bounded. A full source audit must be
  // explicitly requested so the ordinary button cannot rewrite every order.
  if (clean(trigger).toLowerCase() === "manual") return "smart";

  const latestFullMs = Date.parse(latestFullStartedAt || "");
  const intervalMs = Math.max(1, Number(fullSyncIntervalHours) || 24) * 60 * 60 * 1000;
  if (!Number.isFinite(latestFullMs) || Number(nowMs) - latestFullMs >= intervalMs) {
    return "full";
  }
  return "smart";
}

export function sourceOrderChanged(existing = {}, incoming = {}) {
  const current = {
    customerName: clean(existing.customer_name),
    phone: clean(existing.phone),
    secondaryPhone: clean(existing.secondary_phone),
    whatsappPhone: clean(existing.whatsapp_phone),
    district: clean(existing.district),
    city: clean(existing.city),
    address: clean(existing.address),
    addressText: clean(existing.address_text),
    landmark: clean(existing.landmark),
    mapLink: clean(existing.map_link),
    acType: clean(existing.ac_type),
    workType: clean(existing.work_type),
    acCount: Number(existing.ac_count || 0),
    status: clean(existing.status),
    priority: clean(existing.priority),
    deliveryType: clean(existing.delivery_type),
    preferredDate: normalizeDate(existing.preferred_date),
    preferredTime: clean(existing.preferred_time),
    scheduledDate: normalizeDate(existing.scheduled_date),
    scheduledTime: clean(existing.scheduled_time),
    source: clean(existing.source),
    notes: clean(existing.notes),
    serviceItems: canonicalJson(existing.service_items_json || []),
    providerId: clean(existing.provider_id),
    importSource: clean(existing.import_source),
    externalOrderId: clean(existing.external_order_id),
    externalWorkOrderId: clean(existing.external_work_order_id),
    zamilStatus: clean(existing.zamil_status),
  };
  const next = {
    customerName: clean(incoming.customerName),
    phone: clean(incoming.phone),
    secondaryPhone: clean(incoming.secondaryPhone),
    whatsappPhone: clean(incoming.whatsappPhone),
    district: clean(incoming.district),
    city: clean(incoming.city),
    address: clean(incoming.address),
    addressText: clean(incoming.addressText),
    landmark: clean(incoming.landmark),
    mapLink: clean(incoming.mapLink),
    acType: clean(incoming.acType),
    workType: clean(incoming.workType),
    acCount: Number(incoming.acCount || 0),
    status: clean(incoming.status),
    priority: clean(incoming.priority),
    deliveryType: clean(incoming.deliveryType),
    preferredDate: normalizeDate(incoming.preferredDate),
    preferredTime: clean(incoming.preferredTime),
    scheduledDate: normalizeDate(incoming.scheduledDate),
    scheduledTime: clean(incoming.scheduledTime),
    source: clean(incoming.source),
    notes: clean(incoming.notes),
    serviceItems: canonicalJson(incoming.serviceItems || []),
    providerId: clean(incoming.providerId),
    importSource: clean(incoming.importSource),
    externalOrderId: clean(incoming.externalOrderId),
    externalWorkOrderId: clean(incoming.externalWorkOrderId),
    zamilStatus: clean(incoming.zamilStatus),
  };
  return JSON.stringify(current) !== JSON.stringify(next);
}
