import { mapZamilHistory } from "./zamilHistory.js";
const DEFAULT_PAGE_SIZE = 500;
const DEFAULT_MAX_PAGES = 500;

function cleanString(value, maxLength = 1000) {
  return String(value == null ? "" : value).slice(0, maxLength);
}

function cleanDigits(value) {
  return cleanString(value, 120).replace(/[^\d]+/g, "").trim();
}

function sleep(ms) {
  return new Promise((resolve) => globalThis.setTimeout(resolve, Math.max(0, Number(ms) || 0)));
}

export function formatZamilSourceDate(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }

  if (value && typeof value === "object") {
    return formatZamilSourceDate(value.format || value.text || value.date || value.value || value.timestamp);
  }

  const normalized = String(value || "").trim();
  if (!normalized) {
    return "";
  }

  const numeric = Number(normalized);
  if (Number.isFinite(numeric) && numeric > 1000000000) {
    const timestampMs = numeric > 100000000000 ? numeric : numeric * 1000;
    return new Date(timestampMs).toISOString().slice(0, 10);
  }

  const dayFirstMatch = normalized.match(/^(\d{1,2})-(\d{1,2})-(\d{4})(?:\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]m)?)?$/i);
  if (dayFirstMatch) {
    const [, day, month, year] = dayFirstMatch;
    return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  const yearFirstMatch = normalized.match(/^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s]+\d{1,2}:\d{2}(?::\d{2})?(?:\.\d+)?(?:Z|[+-]\d{2}:?\d{2})?)?$/);
  if (yearFirstMatch) {
    const [, year, month, day] = yearFirstMatch;
    return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
  }

  return normalized.slice(0, 10);
}

export function resolveZamilTaskDate(record = {}) {
  return resolveZamilTaskDateInfo(record).date;
}

export function resolveZamilTaskDateInfo(record = {}) {
  const candidates = [
    // After rescheduling, Zamil can leave the selected/auto-assigned values on
    // the old date while installationDate contains the current appointment.
    { basis: "installation", value: record.installationDate?.format },
    { basis: "installation", value: record.installationDate },
    { basis: "installation", value: record.selectedInstallationDate },
    { basis: "installation", value: record.autoAssignedInstallationDate },
    { basis: "delivery", value: record.selectedDeliveryDate },
    { basis: "delivery", value: record.deliveryDate?.format },
    { basis: "delivery", value: record.deliveryDate },
    { basis: "pickup", value: record.selectedPickupDate },
    { basis: "pickup", value: record.pickupDate?.format },
    { basis: "pickup", value: record.pickupDate },
    { basis: "created", value: record.createdAt?.format },
    { basis: "created", value: record.createdAt },
  ];

  for (const candidate of candidates) {
    const date = formatZamilSourceDate(candidate.value);
    if (date) {
      return { date, basis: candidate.basis };
    }
  }

  return { date: new Date().toISOString().slice(0, 10), basis: "fallback" };
}

export function resolveZamilCreatedDate(record = {}) {
  return formatZamilSourceDate(record.createdAt?.format || record.createdAt?.text || record.createdAt);
}

export function createZamilOrderSourceEngine(deps = {}) {
  const requestZamil = deps.requestZamil;
  if (typeof requestZamil !== "function") {
    throw new Error("Zamil source engine requires a requestZamil dependency.");
  }

  async function fetchPreview(env, options = {}) {
    const pageSize = Math.max(1, Math.min(DEFAULT_PAGE_SIZE, Number(env.ZAMIL_SOURCE_SYNC_PAGE_SIZE || DEFAULT_PAGE_SIZE) || DEFAULT_PAGE_SIZE));
    const maxPages = Math.max(1, Math.min(DEFAULT_MAX_PAGES, Number(env.ZAMIL_SOURCE_SYNC_MAX_PAGES || DEFAULT_MAX_PAGES) || DEFAULT_MAX_PAGES));
    const queryParams = options.queryParams || {};
    const maxRows = options.maxRows;
    const seenPages = maxRows === undefined ? null : new Set();
    const orders = [];
    const rawRecords = [];
    const invalidRows = [];
    let totalRows = 0;
    let pagesRead = 0;

    for (let page = 1; page <= maxPages; page += 1) {
      const response = await requestPageWithRetry(
        env,
        buildWorkOrdersPath({ page, pageSize, queryParams }),
        options.signal ? { method: "GET", signal: options.signal } : { method: "GET" },
        { page }
      );
      options.signal?.throwIfAborted();
      const body = response?.body || {};
      const records = Array.isArray(body.records) ? body.records : [];
      const pagination = body.paginationInfo || {};
      totalRows = Math.max(totalRows, Number(pagination.totalRecords || 0) || 0);
      pagesRead = page;
      const numberOfPages = Number(pagination.numberOfPages || 0) || 0;
      const reachedEnd = !records.length || (numberOfPages > 0 && page >= numberOfPages);

      if (seenPages) {
        if (totalRows > maxRows || rawRecords.length + records.length > maxRows) {
          throw new Error(`Zamil export exceeded the row limit (${maxRows}) at page ${page}.`);
        }
        if (numberOfPages > maxPages || (!reachedEnd && page === maxPages)) {
          throw new Error(`Zamil export exceeded the page limit (${maxPages}).`);
        }
        const ids = records.map(record => cleanDigits(record?.id));
        if (ids.length && ids.every(Boolean)) {
          const pageKey = ids.sort().join(",");
          if (seenPages.has(pageKey)) {
            throw new Error(`Zamil export returned a repeated page at page ${page}.`);
          }
          seenPages.add(pageKey);
        }
      }

      records.forEach((record, index) => {
        rawRecords.push(record);
        const mapped = mapRecordToImportOrder(record, {
          page,
          rowNumber: (page - 1) * pageSize + index + 1,
          syncScope: options.scope || "",
        });
        if (mapped?.error) {
          invalidRows.push(mapped.error);
        } else if (mapped) {
          orders.push(mapped);
        }
      });

      if (reachedEnd) {
        break;
      }
    }

    return {
      orders,
      rawRecords,
      invalidRows,
      summary: {
        totalRows: totalRows || orders.length + invalidRows.length,
        validOrders: orders.length,
        invalidRows: invalidRows.length,
        pagesRead,
        source: "zamil-api",
        scope: options.scope || "full",
        queryParams,
      },
    };
  }

  async function fetchOrderById(env, workOrderId, options = {}) {
    const normalizedId = cleanDigits(workOrderId);
    if (!normalizedId) {
      throw new Error("A numeric Zamil work order ID is required.");
    }
    const response = await requestPageWithRetry(
      env,
      `installation-teams/work-orders/${encodeURIComponent(normalizedId)}`,
      { method: "GET" },
      { page: 0 },
    );
    const record = response?.body?.workOrder || response?.body;
    const mapped = mapRecordToImportOrder(record, {
      page: 0,
      rowNumber: 0,
      syncScope: options.scope || "task_reconciliation",
    });
    if (mapped?.error) {
      const error = new Error(mapped.error.message || "Invalid Zamil work order detail.");
      error.detail = mapped.error;
      throw error;
    }
    return mapped;
  }

  async function requestPageWithRetry(env, path, options = {}, context = {}) {
    let lastError;
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      options.signal?.throwIfAborted();
      try {
        return await requestZamil(env, path, options);
      } catch (error) {
        options.signal?.throwIfAborted();
        lastError = error;
        const message = cleanString(error?.message || error, 500);
        const retryable =
          message.includes("Invalid Zamil response shape") ||
          message.includes("Network error") ||
          Number(error?.status || error?.httpStatus || 0) >= 500;
        if (!retryable || attempt >= 3) {
          console.warn("Zamil source page read failed", {
            page: Number(context.page || 0),
            attempt,
            message,
          });
          throw error;
        }
        await sleep(250 * attempt);
      }
    }
    throw lastError || new Error("Zamil page read failed.");
  }

  return {
    fetchPreview,
    fetchOrderById,
    mapRecordToImportOrder,
  };
}

function buildWorkOrdersPath({ page, pageSize, queryParams = {} }) {
  const params = new URLSearchParams();
  params.set("page", String(page));
  params.set("limit", String(pageSize));
  for (const [key, value] of Object.entries(queryParams || {})) {
    if (value === undefined || value === null || value === "") continue;
    if (Array.isArray(value)) {
      value
        .filter((item) => item !== undefined && item !== null && item !== "")
        .forEach((item) => params.append(`${key}[]`, String(item)));
    } else {
      params.set(key, String(value));
    }
  }
  return `installation-teams/work-orders?${params.toString()}`;
}

export function mapRecordToImportOrder(record = {}, context = {}) {
  const workOrderId = cleanDigits(record.id);
  const salesOrderId = cleanDigits(record.salesOrder?.id || record.salesOrderId || "");
  const requestNumber = workOrderId || salesOrderId;
  const address = record.shippingAddress || {};
  const customer = record.customer || {};
  const customerName = cleanString(customer.name || address.name || address.fullName || [customer.firstName, customer.lastName].filter(Boolean).join(" "), 200).trim();
  const phone = cleanString(address.phoneNumber || address.nationalPhoneNumber || customer.phoneNumber || customer.nationalPhoneNumber, 80).trim();
  const city = cleanString(address.city?.name || address.cityName || address.city || "", 120).trim() || "غير محدد";
  const addressText = cleanString(address.address || address.enAddress || address.line1 || city, 2000).trim() || city;
  const district = cleanString(address.district?.name || address.district || extractDistrict(addressText, city) || city, 120).trim() || city;
  const taskDateInfo = resolveZamilTaskDateInfo(record);
  const preferredDate = taskDateInfo.date;
  const sourceCreatedDate = resolveZamilCreatedDate(record);
  const items = Array.isArray(record.items) ? record.items : [];
  const acDetails = buildAcDetails(items);
  const devices = buildDeviceSummary(items);
  const statusText = cleanString(record.statusText || record.status, 120).trim();
  const inferredWorkType = inferZamilWorkType(record, taskDateInfo.basis);
  const inferredDeliveryType = inferredWorkType === "Delivery" ? "standard" : "none";

  if (!requestNumber || !customerName || !phone || !preferredDate || !acDetails.length) {
    return {
      error: {
        sheet: "zamil-api",
        rowNumber: context.rowNumber || 0,
        message: "Missing required Zamil API value",
        field: !requestNumber ? "WO ID / SO ID" : !customerName ? "Customer" : !phone ? "Phone" : !preferredDate ? "Schedule date" : "Devices",
      },
    };
  }

  return {
    requestNumber,
    idRef: requestNumber,
    customerName,
    phone,
    secondaryPhone: "",
    whatsappPhone: phone,
    city,
    district,
    addressText,
    landmark: "",
    mapLink: buildMapsLink(addressText),
    sourceChannel: "zamil",
    workType: inferredWorkType,
    serviceSummary: devices || `Zamil order - ${acDetails.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0)} device(s)`,
    externalStatus: statusText,
    importStatus: statusText || record.status || "Scheduled",
    priority: "normal",
    deliveryType: inferredDeliveryType,
    preferredDate,
    taskDate: preferredDate,
    preferredTime: "09:00",
    zamilHistory: mapZamilHistory(record),
    notes: buildOrderNotes(record, { salesOrderId, workOrderId, devices, taskDate: preferredDate, taskDateBasis: taskDateInfo.basis, sourceCreatedDate }),
    soId: salesOrderId || requestNumber,
    woId: workOrderId,
    acDetails,
    primaryAcType: acDetails[0]?.type || "split",
    totalQuantity: acDetails.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0),
    importMeta: {
      source: "zamil-api",
      page: context.page || 0,
      rowNumber: context.rowNumber || 0,
      soId: salesOrderId,
      woId: workOrderId,
      zamilStatus: statusText,
      taskDate: preferredDate,
      taskDateBasis: taskDateInfo.basis,
      sourceCreatedDate,
      syncScope: context.syncScope || "",
    },
  };
}

function inferZamilWorkType(record = {}, taskDateBasis = "") {
  const basis = cleanString(taskDateBasis, 40).trim().toLowerCase();
  const statuses = Array.isArray(record.statuses)
    ? record.statuses.map((item) => cleanString(item?.status || item?.statusText, 120).trim().toLowerCase())
    : [];
  const statusText = cleanString(record.status || record.statusText, 120).trim().toLowerCase();
  const hasPickupOrDeliveryStatus =
    statusText === "pickuprequested" ||
    statusText === "pick up requested" ||
    statusText === "delivered" ||
    statuses.some((status) => ["pickuprequested", "pick up requested", "delivered"].includes(status));
  const hasInstallationSignal = hasZamilInstallationSignal(record, basis);

  if (hasInstallationSignal && basis === "installation") {
    return "Installation";
  }

  if (
    basis === "pickup" ||
    hasPickupOrDeliveryStatus ||
    (basis === "delivery" && !hasInstallationSignal) ||
    (hasZamilDeliverySignal(record) && !hasInstallationSignal)
  ) {
    return "Delivery";
  }
  return "Installation";
}

function hasZamilInstallationSignal(record = {}, taskDateBasis = "") {
  const basis = cleanString(taskDateBasis, 40).trim().toLowerCase();
  if (
    basis === "installation" ||
    formatZamilSourceDate(record.selectedInstallationDate) ||
    formatZamilSourceDate(record.autoAssignedInstallationDate) ||
    formatZamilSourceDate(record.installationDate?.format) ||
    formatZamilSourceDate(record.installationDate) ||
    record.hasInstallation === true
  ) {
    return true;
  }

  const items = Array.isArray(record.items) ? record.items : [];
  return items.some((item) => {
    const salesItem = item?.salesOrderItem || {};
    const itemInstallationFee = Number(item?.installationFees || 0) || 0;
    const salesInstallationFee = Number(salesItem.installationFees || 0) || 0;
    return (
      item?.hasInstallation === true ||
      salesItem.hasInstallationFees === true ||
      itemInstallationFee > 0 ||
      salesInstallationFee > 0
    );
  });
}

function hasZamilDeliverySignal(record = {}) {
  if (record.hasInstallation === false) {
    return true;
  }

  const items = Array.isArray(record.items) ? record.items : [];
  if (!items.length) {
    return false;
  }

  return items.every((item) => {
    const salesItem = item?.salesOrderItem || {};
    const itemInstallationFee = Number(item?.installationFees || 0) || 0;
    const salesInstallationFee = Number(salesItem.installationFees || 0) || 0;
    return (
      item?.hasInstallation === false ||
      salesItem.hasInstallationFees === false ||
      (itemInstallationFee <= 0 && salesInstallationFee <= 0)
    );
  });
}

function buildAcDetails(items = []) {
  const details = [];
  for (const item of Array.isArray(items) ? items : []) {
    const quantity = Math.max(1, Number(item?.quantity || item?.product?.bundledQuantity || 1) || 1);
    const categoryText = cleanString(item?.product?.category?.type || item?.product?.category?.name || item?.product?.name || "", 300).toLowerCase();
    const type = categoryText.includes("window") ? "window" : categoryText.includes("cassette") ? "cassette" : "split";
    // Each line carries its own product name. Without it the runner fell back to the whole-order
    // summary, so every line of a multi-device order repeated the full device list.
    const product = item?.product || {};
    const name = cleanString(product.name || product.model || product.sku || "", 220).trim();
    details.push(name ? { type, quantity, name } : { type, quantity });
  }
  return details.length ? details : [{ type: "split", quantity: 1 }];
}

function buildDeviceSummary(items = []) {
  return (Array.isArray(items) ? items : [])
    .map((item) => {
      const product = item?.product || {};
      const quantity = Math.max(1, Number(item?.quantity || product.bundledQuantity || 1) || 1);
      const name = cleanString(product.name || product.model || product.sku || "AC", 500).trim();
      return `${quantity} x ${name}`;
    })
    .filter(Boolean)
    .join("\n");
}

function buildOrderNotes(record = {}, refs = {}) {
  const lines = [
    refs.devices ? `Devices:\n${refs.devices}` : "",
    `Zamil status: ${cleanString(record.statusText || record.status, 120).trim()}`,
    refs.taskDate ? `Task date: ${refs.taskDate}` : "",
    refs.taskDateBasis ? `Task date basis: ${refs.taskDateBasis}` : "",
    refs.sourceCreatedDate ? `Source created date: ${refs.sourceCreatedDate}` : "",
    refs.salesOrderId ? `SO ID: ${refs.salesOrderId}` : "",
    refs.workOrderId ? `WO ID: ${refs.workOrderId}` : "",
  ];
  const chatLog = (Array.isArray(record.chatMessages) ? record.chatMessages : [])
    .map((entry) => cleanString(entry?.message, 1000).trim())
    .filter(Boolean)
    .join("\n");
  if (chatLog) {
    lines.push(`Chat Log:\n${chatLog}`);
  }
  return lines.filter(Boolean).join("\n");
}

function buildMapsLink(addressText) {
  const query = String(addressText || "").trim();
  return query ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}` : "";
}

function extractDistrict(addressText, city) {
  const normalizedCity = String(city || "").trim().toLowerCase();
  const parts = String(addressText || "")
    .replace(/^.*?\s-\s*/, "")
    .split(",")
    .map((part) => String(part || "").trim())
    .filter(Boolean);

  if (!parts.length) {
    return String(city || "").trim();
  }

  const cityIndex = parts.findIndex((part) => String(part || "").trim().toLowerCase() === normalizedCity);
  if (cityIndex > 0) {
    return parts[cityIndex - 1];
  }

  return parts[1] || parts[0] || String(city || "").trim();
}
