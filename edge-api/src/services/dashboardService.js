import { getDatabase } from "../db/index.js";

export async function readOperationsSummary(env, database = getDatabase(env)) {
  const row = await database.operations.getOperationsSummaryRow();

  return {
    totalOrders: Number(row?.total_orders || 0),
    pendingOrders: Number(row?.pending_orders || 0),
    activeOrders: Number(row?.active_orders || 0),
    completedOrders: Number(row?.completed_orders || 0),
    inTransitOrders: Number(row?.in_transit_orders || 0),
    canceledOrders: Number(row?.canceled_orders || 0),
    returnRequestOrders: Number(row?.return_request_orders || 0),
    returnOverdueOrders: Number(row?.return_overdue_orders || 0),
    totalDevices: Number(row?.total_devices || 0),
  };
}

export async function readServiceTimeStandards(env, database = getDatabase(env)) {
  const { results } = await database.operations.listServiceTimeStandardRows();

  return normalizeServiceTimeStandards(
    (results || []).map((row) => ({
      standardKey: row.standard_key,
      label: row.label,
      arLabel: row.ar_label,
      durationMinutes: row.duration_minutes,
      sortOrder: row.sort_order,
    }))
  );
}

export async function readInternalAreaClusters(env, database = getDatabase(env)) {
  const { results } = await database.operations.listInternalAreaClusterRows();

  return normalizeInternalAreaClusters(
    (results || []).map((row) => ({
      city: row.city,
      district: row.district,
      areaKey: row.area_key,
      label: row.label,
      arLabel: row.ar_label,
      sortOrder: row.sort_order,
    }))
  );
}

export function normalizeServiceTimeStandards(items = []) {
  return (Array.isArray(items) ? items : [])
    .map((item, index) => {
      const standardKey = String(item?.standardKey || "").trim();
      const label = String(item?.label || "").trim();
      const arLabel = String(item?.arLabel || "").trim();
      const durationMinutes = Math.max(1, Number(item?.durationMinutes) || 0);

      if (!standardKey || !label || !arLabel || !durationMinutes) {
        return null;
      }

      return {
        standardKey,
        label,
        arLabel,
        durationMinutes,
        sortOrder: Math.max(1, Number(item?.sortOrder) || index + 1),
      };
    })
    .filter(Boolean)
    .sort((left, right) => left.sortOrder - right.sortOrder || left.label.localeCompare(right.label));
}

export function normalizeAreaText(value) {
  return String(value || "").trim().toLowerCase();
}

export function resolveInternalAreaCluster(location, areaClusters = []) {
  const city = String(location?.city || "").trim();
  const district = String(location?.district || "").trim();
  const matched =
    (areaClusters || []).find(
      (entry) =>
        normalizeAreaText(entry?.city) === normalizeAreaText(city) &&
        normalizeAreaText(entry?.district) === normalizeAreaText(district)
    ) || null;
  const fallbackLabel = [district, city].filter(Boolean).join(" - ") || "General pool";
  const fallbackArLabel = [district, city].filter(Boolean).join(" - ") || "منطقة عامة";

  return {
    internalAreaKey:
      String(
        matched?.areaKey ||
          `${normalizeAreaText(city || "general") || "general"}-${normalizeAreaText(district || "general") || "general"}`
      ).trim() || "general",
    internalAreaLabel: String(matched?.label || fallbackLabel).trim() || fallbackLabel,
    internalAreaArLabel: String(matched?.arLabel || fallbackArLabel).trim() || fallbackArLabel,
    internalAreaSortOrder: Math.max(1, Number(matched?.sortOrder) || 999),
    internalAreaMatched: Boolean(matched),
  };
}

export function normalizeInternalAreaClusters(items = []) {
  const seen = new Set();

  return (Array.isArray(items) ? items : [])
    .map((item, index) => {
      const city = String(item?.city || "").trim();
      const district = String(item?.district || "").trim();
      const dedupeKey = `${normalizeAreaText(city)}::${normalizeAreaText(district)}`;

      if (!city || !district || seen.has(dedupeKey)) {
        return null;
      }

      seen.add(dedupeKey);

      const areaKey = String(item?.areaKey || item?.label || dedupeKey).trim() || dedupeKey;
      const label = String(item?.label || areaKey).trim() || areaKey;
      const arLabel = String(item?.arLabel || label).trim() || label;

      return {
        city,
        district,
        areaKey,
        label,
        arLabel,
        sortOrder: Math.max(1, Number(item?.sortOrder) || index + 1),
      };
    })
    .filter(Boolean)
    .sort(
      (left, right) =>
        left.sortOrder - right.sortOrder ||
        left.label.localeCompare(right.label) ||
        left.city.localeCompare(right.city) ||
        left.district.localeCompare(right.district)
    );
}
