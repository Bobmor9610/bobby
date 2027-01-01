// Customer-paid installation orders (design 2027-01-01): error codes and the shape gate in front of the cpo_* functions.
// Pure, no I/O. The database re-checks every rule (actor, catalog, prices, caps, state) in one transaction.

import { MONEY_PATTERN, QUANTITY_PATTERN } from "./awMoney.js";

export const CUSTOMER_PAID_SOURCE = "customer_paid";

const error = (status, message) => Object.freeze({ status, message });

// Every code the cpo_* functions and the helpers they call can raise, plus the Worker's own.
// Input errors (SQLSTATE P0001) answer 422, state conflicts (PT409) 409.
export const CPO_ERRORS = Object.freeze({
  CPO_DISABLED: error(404, "طلبات التركيب المدفوع غير مفعلة."),
  CPO_ORDER_NOT_FOUND: error(404, "طلب التركيب المدفوع غير موجود."),
  CPO_PAYLOAD_INVALID: error(422, "بيانات الطلب غير صالحة."),
  CPO_LINES_INVALID: error(422, "بنود الطلب غير صالحة."),
  CPO_COMPANY_NOT_SUPPORTED: error(422, "طلبات الشركات غير مدعومة حالياً."),
  CPO_SOURCE_NOT_ELIGIBLE: error(422, "طلب التوصيل غير مؤهل لطلب تركيب مدفوع."),
  CPO_SOURCE_RESERVED: error(422, "مصدر «تركيب مدفوع» لا يُنشأ إلا من طلب التركيب المدفوع."),
  CPO_QUANTITY_EXCEEDS_DELIVERED: error(409, "عدد وحدات التركيب أكبر من الوحدات المسلمة المتبقية."),
  CPO_ALREADY_SUBMITTED: error(409, "أُرسل الطلب للدفع من قبل. ألغِ طلب الدفع أولاً."),
  CPO_INVALID_STATE: error(409, "حالة الطلب لا تسمح بهذا الإجراء."),
  CPO_TECHNICIAN_REQUIRED: error(409, "أسند الطلب إلى فني قبل إرساله للدفع."),
  CPO_PAYMENT_REQUIRED: error(409, "لا يمكن إنهاء الطلب قبل الدفع."),
  CPO_REASSIGN_AFTER_SUBMIT: error(409, "ألغِ طلب الدفع قبل تغيير الفني."),
  CPO_QUOTE_REQUEST_ONLY: error(409, "هذا طلب تركيب مدفوع: أضف الأعمال الإضافية كزيادة على الطلب المدفوع."),
  CPO_BUSY: error(409, "الطلب قيد التحديث الآن. أعد المحاولة بعد لحظات."),
  CPO_CONTENT_TYPE_REQUIRED: error(415, "يجب إرسال البيانات بصيغة JSON."),
  CPO_PAYLOAD_TOO_LARGE: error(413, "حجم البيانات أكبر من المسموح."),
  CPO_UNAVAILABLE: error(503, "الخدمة غير متاحة مؤقتاً. أعد المحاولة."),
  AW_ACTOR_INVALID: error(403, "ليست لديك صلاحية لهذا الإجراء."),
  AW_ACTOR_NOT_FOUND: error(403, "ليست لديك صلاحية لهذا الإجراء."),
  AW_REQUEST_NOT_FOUND: error(404, "طلب الدفع غير موجود."),
  AW_INVALID_STATE: error(409, "حالة طلب الدفع لا تسمح بهذا الإجراء."),
  AW_VERSION_CONFLICT: error(409, "تغير طلب الدفع. حدّث الصفحة ثم أعد المحاولة."),
  AW_CONTRACTOR_UNRESOLVED: error(409, "لا يمكن تحديد المقاول المسؤول عن الفني المسند."),
  AW_IDEMPOTENCY_KEY_REUSED: error(409, "استُخدم مفتاح العملية نفسه لطلب مختلف."),
  AW_IDEMPOTENCY_INVALID: error(422, "مفتاح منع التكرار (Idempotency-Key) مفقود أو غير صالح."),
  AW_QUANTITY_INVALID: error(422, "الكمية غير صالحة."),
  AW_MONEY_FORMAT_INVALID: error(422, "صيغة المبلغ غير صالحة."),
  AW_MONEY_INVALID: error(422, "المبلغ غير صالح."),
  AW_DISCOUNT_EXCEEDS_LINE: error(422, "الخصم أكبر من قيمة البند."),
});

export class CustomerPaidError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
    this.status = CPO_ERRORS[code].status;
  }
}

// The service_orders triggers can fire under any order route (completion, cancel or other status change, assignment).
const ORDER_GUARD_CODES = /\bCPO_(?:PAYMENT_REQUIRED|REASSIGN_AFTER_SUBMIT|ALREADY_SUBMITTED)\b/;
export function orderGuardFailure(dbError) {
  if (dbError?.code !== "PT409") return null;
  const code = String(dbError.message || "").match(ORDER_GUARD_CODES)?.[0];
  return code ? { code, message: CPO_ERRORS[code].message, status: CPO_ERRORS[code].status } : null;
}

// Only cpo_create_order writes the customer_paid source; ordinary order writes are refused.
export const setsCustomerPaidSource = (body) => ["orderSourceCode", "order_source_code", "sourceChannel", "source"]
  .some((key) => String(body?.[key] || "").trim().toLowerCase() === CUSTOMER_PAID_SOURCE);

// ---------------------------------------------------------------------------------------------
// Delivery-only source: the server mirror of isDeliveryOnlyTaskOrder in
// frontend/src/utils/internalOrders.js, applied to the same mapped order the web app receives.

const DELIVERY_STATUSES = new Set(["ready to pickup", "pick up requested", "shipped", "delivered", "return request"]);

function dateOnly(value) {
  const text = String(value || "").trim();
  const iso = text.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) return `${iso[1]}-${iso[2].padStart(2, "0")}-${iso[3].padStart(2, "0")}`;
  const dmy = text.match(/(\d{1,2})[-/](\d{1,2})[-/](\d{4})/);
  return dmy ? `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}` : "";
}

// `label` is one of the fixed labels below, none with regex metacharacters.
function noteValue(order, label) {
  const direct = String(order[label] || order.importMeta?.[label] || "").trim();
  if (direct) return direct;
  const match = String(order.notes || "").match(new RegExp(`(?:^|\\n)${label}\\s*:\\s*(.+?)(?:\\n|$)`, "i"));
  return String(match?.[1] || "").trim();
}

export function isDeliveryOnlyOrder(order = {}) {
  const appointment = String(order.closurePolicy || "").trim() === "internal_direct"
    ? dateOnly(order.scheduledDate) || dateOnly(order.preferredDate)
    : "";
  if (appointment || dateOnly(order.installationDate || noteValue(order, "Installation date"))) return false;
  const basis = String(order.taskDateBasis || order.importMeta?.taskDateBasis || noteValue(order, "Task date basis")).trim().toLowerCase();
  const status = String(noteValue(order, "Zamil status") || noteValue(order, "Excel status") || order.zamilStatus
    || order.externalStatus || order.excelStatus || order.importMeta?.excelStatus || "").trim().toLowerCase();
  return Boolean(dateOnly(order.deliveryDate || noteValue(order, "Delivery date"))
    || dateOnly(order.pickupDate || noteValue(order, "Pickup date"))
    || basis === "delivery" || basis === "pickup" || DELIVERY_STATUSES.has(status));
}

// ---------------------------------------------------------------------------------------------
// Request bodies. Objects are rebuilt with known keys only.

const refuse = (code = "CPO_PAYLOAD_INVALID") => { throw new CustomerPaidError(code); };
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const onlyKeys = (body, allowed, code) => {
  if (!isObject(body) || Object.keys(body).some((key) => !allowed.includes(key))) refuse(code);
};

function text(value, maximum, { min = 1, code } = {}) {
  if ((value === undefined || value === null) && min === 0) return "";
  if (typeof value !== "string") refuse(code);
  const trimmed = value.trim();
  if (trimmed.length < min || trimmed.length > maximum) refuse(code);
  return trimmed;
}

function positiveInteger(value, code) {
  const parsed = typeof value === "string" && /^[1-9]\d{0,15}$/.test(value) ? Number(value) : value;
  if (!Number.isSafeInteger(parsed) || parsed <= 0) refuse(code);
  return parsed;
}

const LINES = "CPO_LINES_INVALID";

function matching(value, pattern) {
  if (typeof value !== "string" || !pattern.test(value)) refuse(LINES);
  return value;
}

function normalizeLine(line) {
  if (!isObject(line)) refuse(LINES);
  const catalog = line.catalogItemId !== undefined;
  onlyKeys(line, catalog ? ["catalogItemId", "quantity", "discountRequested", "discountReason"] : ["customLabel", "quantity", "unitPrice", "reason"], LINES);
  const quantity = matching(line.quantity, QUANTITY_PATTERN);
  if (Number(quantity) <= 0) refuse(LINES);
  if (!catalog) {
    return {
      customLabel: text(line.customLabel, 300, { code: LINES }), quantity,
      unitPrice: matching(line.unitPrice, MONEY_PATTERN), reason: text(line.reason, 500, { min: 3, code: LINES }),
    };
  }
  const normalized = { catalogItemId: positiveInteger(line.catalogItemId, LINES), quantity };
  if (line.discountRequested !== undefined) normalized.discountRequested = matching(line.discountRequested, MONEY_PATTERN);
  const discounted = Number(normalized.discountRequested || 0) > 0;
  const reason = text(line.discountReason, 500, { min: discounted ? 3 : 0, code: LINES });
  if (reason) normalized.discountReason = reason;
  return normalized;
}

export function normalizeCreate(body) {
  onlyKeys(body, ["sourceOrderId", "buyerKind", "customer", "preferredDate", "lines"]);
  if (body.buyerKind === "company") refuse("CPO_COMPANY_NOT_SUPPORTED");
  if (body.buyerKind !== undefined && body.buyerKind !== "individual") refuse();
  const { customer } = body;
  onlyKeys(customer, ["name", "phone", "secondaryPhone", "city", "district", "address", "mapLink"]);
  if (typeof body.preferredDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(body.preferredDate)) refuse();
  if (!Array.isArray(body.lines) || body.lines.length < 1 || body.lines.length > 20) refuse(LINES);
  return {
    ...(body.sourceOrderId === undefined || body.sourceOrderId === null ? {} : { sourceOrderId: positiveInteger(body.sourceOrderId) }),
    buyerKind: "individual",
    customer: {
      name: text(customer.name, 200),
      phone: text(customer.phone, 20),
      secondaryPhone: text(customer.secondaryPhone, 20, { min: 0 }),
      city: text(customer.city, 100),
      district: text(customer.district, 100),
      address: text(customer.address, 500),
      mapLink: text(customer.mapLink, 1000, { min: 0 }),
    },
    preferredDate: body.preferredDate,
    lines: body.lines.map(normalizeLine),
  };
}

export function normalizeSubmit(body) {
  onlyKeys(body, []);
  return {};
}

export function normalizeCancel(body) {
  onlyKeys(body, ["reason"]);
  return { reason: text(body.reason, 1000, { min: 3 }) };
}

export function normalizeConfirmPrice(body) {
  onlyKeys(body, ["expectedVersion"]);
  if (typeof body.expectedVersion !== "number") refuse();
  return { expectedVersion: positiveInteger(body.expectedVersion) };
}
