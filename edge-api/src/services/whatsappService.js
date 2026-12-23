import { getDatabase } from "../db/index.js";

function digitsOnly(value = "") {
  return String(value || "")
    .replace(/[٠-٩]/g, (digit) => String("٠١٢٣٤٥٦٧٨٩".indexOf(digit)))
    .replace(/[۰-۹]/g, (digit) => String("۰۱۲۳۴۵۶۷۸۹".indexOf(digit)))
    .replace(/\D/g, "")
    .replace(/^00/, "");
}

export function normalizeWhatsAppRecipient(value = "") {
  const digits = digitsOnly(value);
  if (!digits) {
    return "";
  }
  if (digits.startsWith("9660")) {
    return `966${digits.slice(4)}`;
  }
  if (digits.startsWith("966") && digits.length >= 12) {
    return digits.slice(0, 12);
  }
  if (digits.startsWith("05") && digits.length === 10) {
    return `966${digits.slice(1)}`;
  }
  if (digits.startsWith("5") && digits.length === 9) {
    return `966${digits}`;
  }
  if (digits.startsWith("0") && digits.length === 10) {
    return `966${digits.slice(1)}`;
  }
  return digits;
}

export function readWhatsAppSettingsFromEnv(env = {}) {
  return {
    verifyToken: String(env.WHATSAPP_VERIFY_TOKEN || "").trim(),
    appSecret: String(env.WHATSAPP_APP_SECRET || env.META_APP_SECRET || "").trim(),
    accessToken: String(env.WHATSAPP_ACCESS_TOKEN || env.META_ACCESS_TOKEN || "").trim(),
    phoneNumberId: String(env.WHATSAPP_PHONE_NUMBER_ID || "").trim(),
    graphVersion: String(env.WHATSAPP_GRAPH_VERSION || "v25.0").trim(),
    accessCodeTemplateName: String(env.WHATSAPP_ACCESS_CODE_TEMPLATE_NAME || "").trim(),
    defaultTemplateName: String(env.WHATSAPP_DEFAULT_TEMPLATE_NAME || "order_update_ar").trim(),
    defaultTemplateLanguage: String(env.WHATSAPP_DEFAULT_TEMPLATE_LANGUAGE || "ar").trim(),
    businessDisplayName: String(env.WHATSAPP_BUSINESS_DISPLAY_NAME || "kumeel work").trim(),
  };
}

export function isWhatsAppCloudConfigured(settings = {}) {
  return Boolean(settings.accessToken && settings.phoneNumberId);
}

function mapWhatsAppRow(row = {}) {
  return {
    id: Number(row.id || 0),
    waMessageId: String(row.wa_message_id || ""),
    direction: String(row.direction || ""),
    fromPhone: String(row.from_phone || ""),
    toPhone: String(row.to_phone || ""),
    contactName: String(row.contact_name || ""),
    messageType: String(row.message_type || "text"),
    body: String(row.body || ""),
    status: String(row.status || ""),
    serviceOrderId: row.service_order_id ? Number(row.service_order_id) : null,
    requestNumber: String(row.request_number || ""),
    createdAt: String(row.created_at || ""),
    updatedAt: String(row.updated_at || ""),
    isTeam: String(row.direction || "") === "outbound",
  };
}

function whatsappDatabase(env) {
  const db = getDatabase(env).whatsapp;
  if (!db) throw new Error("WhatsApp requires the supported Supabase persistence adapter.");
  return db;
}

function numericOrderId(order) {
  const id = Number(String(order?.id || '').replace(/^ORD-/, ''));
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export async function listOrderWhatsAppMessages(env, order, limit = 100) {
  const id = numericOrderId(order);
  const phone = readWhatsAppSettingsFromEnv(env).phoneNumberId;
  if (!id || !phone) return [];
  return (await whatsappDatabase(env).listForOrder(id, phone, limit)).map(mapWhatsAppRow);
}

export async function hasOpenCustomerServiceWindow(env, recipientPhone) {
  const normalized = normalizeWhatsAppRecipient(recipientPhone);
  const phone = readWhatsAppSettingsFromEnv(env).phoneNumberId;
  if (!normalized || !phone) return false;
  const row = await whatsappDatabase(env).latestInbound(normalized, phone);
  const sourceTime = Date.parse(String(row?.source_timestamp || ''));
  const age = Date.now() - sourceTime;
  return Number.isFinite(sourceTime) && age >= 0 && age < 24 * 60 * 60 * 1000;
}

function sourceTimestamp(value) {
  const seconds = Number(value);
  const milliseconds = seconds * 1000;
  // Unknown/malformed/future provider times are kept in the event evidence,
  // but cannot authorize free-text sends or advance delivery status.
  return /^\d+$/.test(String(value || '')) && Number.isFinite(milliseconds)
    && milliseconds > 0 && milliseconds <= Date.now() && milliseconds <= 8640000000000000
    ? new Date(milliseconds).toISOString() : null;
}

export function extractIncomingWhatsAppMessages(payload = {}) {
  const entries = Array.isArray(payload.entry) ? payload.entry : [];
  const messages = [];

  for (const entry of entries) {
    const changes = Array.isArray(entry?.changes) ? entry.changes : [];
    for (const change of changes) {
      const value = change?.value || {};
      const phoneNumberId = String(value?.metadata?.phone_number_id || "").trim();
      const contactName = String(value?.contacts?.[0]?.profile?.name || "").trim();
      const batch = Array.isArray(value?.messages) ? value.messages : [];
      for (const message of batch) {
        messages.push({
          phoneNumberId,
          contactName,
          from: String(message?.from || "").trim(),
          messageId: String(message?.id || "").trim(),
          timestamp: String(message?.timestamp || "").trim(),
          contextId: String(message?.context?.id || "").trim(),
          type: String(message?.type || "").trim(),
          text: String(message?.text?.body || message?.button?.text || "").trim(),
        });
      }
    }
  }

  return messages;
}

export function extractWhatsAppStatuses(payload = {}) {
  const entries = Array.isArray(payload.entry) ? payload.entry : [];
  const statuses = [];

  for (const entry of entries) {
    const changes = Array.isArray(entry?.changes) ? entry.changes : [];
    for (const change of changes) {
      const value = change?.value || {};
      const phoneNumberId = String(value?.metadata?.phone_number_id || "").trim();
      const batch = Array.isArray(value?.statuses) ? value.statuses : [];
      for (const status of batch) {
        statuses.push({
          phoneNumberId,
          messageId: String(status?.id || "").trim(),
          status: String(status?.status || "").trim(),
          recipientId: String(status?.recipient_id || "").trim(),
          timestamp: String(status?.timestamp || "").trim(),
        });
      }
    }
  }

  return statuses;
}

export async function persistWhatsAppWebhookPayload(env, payload = {}) {
  const phone = readWhatsAppSettingsFromEnv(env).phoneNumberId;
  if (!phone) {
    const error = new Error("WhatsApp business phone is not configured.");
    error.statusCode = 503; throw error;
  }
  const incomingMessages = extractIncomingWhatsAppMessages(payload);
  const statusUpdates = extractWhatsAppStatuses(payload);
  const events = [
    ...incomingMessages.map(m => ({ ...m, id: m.messageId, kind: 'inbound', from: normalizeWhatsAppRecipient(m.from) })),
    ...statusUpdates.map(m => ({ ...m, id: m.messageId, kind: 'status' })),
  ];
  // Validate the entire batch before writing even its first event.
  if (events.some(e => e.phoneNumberId !== phone)) {
    const error = new Error("WhatsApp business phone does not match this environment.");
    error.statusCode = 403; throw error;
  }
  let storedInbound = 0; let updatedStatuses = 0;
  for (const event of events) {
    if (!event.id) continue;
    const result = await whatsappDatabase(env).ingest(phone, { ...event, sourceTimestamp: sourceTimestamp(event.timestamp) });
    if (result.stored && event.kind === 'inbound') storedInbound++;
    if (result.stored && event.kind === 'status') updatedStatuses++;
  }
  return { incomingCount: incomingMessages.length, storedInbound, statusCount: statusUpdates.length, updatedStatuses };
}

async function callWhatsAppGraphApi(settings, body, fetchImpl = fetch) {
  const response = await fetchImpl(
    `https://graph.facebook.com/${settings.graphVersion}/${settings.phoneNumberId}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${settings.accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    }
  );

  const raw = await response.text();
  let payload = {};
  try {
    payload = raw ? JSON.parse(raw) : {};
  } catch {
    payload = { raw };
  }

  if (!response.ok) {
    const message =
      payload?.error?.message ||
      payload?.message ||
      `WhatsApp API failed with HTTP ${response.status}`;
    const error = new Error(message);
    error.statusCode = response.status;
    error.payload = payload;
    throw error;
  }

  return payload;
}

export async function sendWhatsAppTextMessage(settings, recipientPhone, text, fetchImpl = fetch) {
  const to = normalizeWhatsAppRecipient(recipientPhone);
  if (!to) {
    throw new Error("Customer WhatsApp phone is missing.");
  }
  if (!text.trim()) {
    throw new Error("Message text is required.");
  }

  return callWhatsAppGraphApi(
    settings,
    {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to,
      type: "text",
      text: { body: text.trim() },
    },
    fetchImpl
  );
}

export async function sendWhatsAppTemplateMessage(
  settings,
  recipientPhone,
  { templateName, languageCode, bodyParameters = [] } = {},
  fetchImpl = fetch
) {
  const to = normalizeWhatsAppRecipient(recipientPhone);
  if (!to) {
    throw new Error("Customer WhatsApp phone is missing.");
  }

  const name = String(templateName || settings.defaultTemplateName || "").trim();
  const language = String(languageCode || settings.defaultTemplateLanguage || "ar").trim();
  if (!name) {
    throw new Error("WhatsApp template name is not configured.");
  }

  const components = [];
  const parameters = (Array.isArray(bodyParameters) ? bodyParameters : [])
    .map((value) => String(value || "").trim())
    .filter(Boolean)
    .map((value) => ({ type: "text", text: value }));

  if (parameters.length) {
    components.push({
      type: "body",
      parameters,
    });
  }

  return callWhatsAppGraphApi(
    settings,
    {
      messaging_product: "whatsapp",
      to,
      type: "template",
      template: {
        name,
        language: { code: language },
        ...(components.length ? { components } : {}),
      },
    },
    fetchImpl
  );
}

// The caller must resolve the authorized recipient before handing it to this transport.
export async function sendCustomerAccessCode(settings, recipient, code, fetchImpl = fetch) {
  if (!isWhatsAppCloudConfigured(settings) || !settings.accessCodeTemplateName) {
    throw new Error("Customer access code messaging is not configured.");
  }
  if (typeof recipient !== "string" || !/^\+?[1-9]\d{7,14}$/.test(recipient)) {
    throw new Error("An international recipient number is required.");
  }
  if (typeof code !== "string" || !/^\d{6}$/.test(code)) {
    throw new Error("A six-digit access code is required.");
  }

  const parameters = [{ type: "text", text: code }];
  let response;
  try {
    response = await callWhatsAppGraphApi(settings, {
      messaging_product: "whatsapp",
      to: recipient.replace(/^\+/, ""),
      type: "template",
      template: {
        name: settings.accessCodeTemplateName,
        language: { code: "ar" },
        components: [
          { type: "body", parameters },
          { type: "button", sub_type: "url", index: "0", parameters },
        ],
      },
    }, fetchImpl);
  } catch {
    // Provider and transport errors can echo the submitted code.
    throw new Error("WhatsApp access code submission could not be confirmed.");
  }
  const messageId = response?.messages?.[0]?.id;
  if (typeof messageId !== "string" || !messageId.trim()) {
    throw new Error("WhatsApp access code submission could not be confirmed.");
  }
  return { messageId };
}

export async function sendOrderWhatsAppMessage(env, order, options = {}, fetchImpl = fetch) {
  const key = String(options.idempotencyKey || '');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(key)) {
    const error = new Error('Idempotency-Key UUID is required.'); error.statusCode = 428; throw error;
  }
  const actor = options.actor;
  if (!actor?.role || !Number(actor.sub || actor.id)) {
    const error = new Error('Authenticated send identity required.'); error.statusCode = 403; throw error;
  }
  const settings = readWhatsAppSettingsFromEnv(env);
  if (!isWhatsAppCloudConfigured(settings)) {
    const error = new Error('WhatsApp Cloud API is not configured on the server.'); error.statusCode = 503; throw error;
  }
  const orderId = numericOrderId(order);
  const normalizedRecipient = normalizeWhatsAppRecipient(order?.whatsapp_phone || order?.whatsappPhone || order?.phone || '');
  if (!orderId || !normalizedRecipient) { const error = new Error('Valid order and customer phone required.'); error.statusCode = 400; throw error; }
  const customMessage = String(options.message || "").trim();
  const mode = String(options.mode || "").trim().toLowerCase();
  const customerName = String(order?.customer_name || order?.customerName || "عميلنا").trim() || "عميلنا";
  const requestNumber = String(order?.request_number || order?.requestNumber || order?.soId || "").trim();

  let graphResponse;
  let deliveryMode = "text";
  let sentBody = customMessage;


  const database = whatsappDatabase(env);
  const token = crypto.randomUUID();
  const templateName = String(options.templateName || settings.defaultTemplateName);
  const templateLanguage = String(options.templateLanguage || settings.defaultTemplateLanguage);
  const parameters = Array.isArray(options.templateParameters) ? options.templateParameters.map(value => String(value || '').trim()).filter(Boolean) : [customerName, requestNumber || '—'];
  let windowOpen = false;
  if (customMessage || !['template', 'reminder'].includes(mode)) windowOpen = await hasOpenCustomerServiceWindow(env, normalizedRecipient);
  const useText = Boolean(customMessage || (!['template', 'reminder'].includes(mode) && windowOpen));
  deliveryMode = useText ? 'text' : 'template';
  sentBody = useText ? customMessage || `مرحباً ${customerName}، بخصوص طلبكم رقم ${requestNumber || '—'}.` : `تذكير بخصوص الطلب ${requestNumber || '—'}`;
  const requestIdentity = customMessage ? { type: 'text', message: customMessage }
    : { type: ['template', 'reminder'].includes(mode) ? 'template' : 'auto',
      templateName: options.templateName || null, templateLanguage: options.templateLanguage || null,
      templateParameters: Array.isArray(options.templateParameters) ? options.templateParameters.map(String) : null };
  const transport = useText ? { messaging_product: 'whatsapp', recipient_type: 'individual', to: normalizedRecipient, type: 'text', text: { body: sentBody } }
    : { messaging_product: 'whatsapp', to: normalizedRecipient, type: 'template', template: { name: templateName,
      language: { code: templateLanguage }, ...(parameters.length ? { components: [{ type: 'body', parameters: parameters.map(text => ({ type: 'text', text })) }] } : {}) } };
  const semanticPayload = { orderId, phoneNumberId: settings.phoneNumberId, recipient: normalizedRecipient, request: requestIdentity, transport };
  const claimed = await database.beginSend(actor, key, token, semanticPayload);
  const visible = (attempt) => Object.fromEntries(Object.entries(attempt).filter(([key]) => !['leaseToken', 'claimed'].includes(key)));
  const result = async (attempt, message = null) => {
    let messages = []; let historyAvailable = true;
    try { messages = await listOrderWhatsAppMessages(env, order); } catch { historyAvailable = false; }
    return { available: true, attempt: visible(attempt), messages, historyAvailable, deliveryMode,
      recipientPhone: normalizedRecipient, waMessageId: attempt.providerMessageId || '', message,
      httpStatus: attempt.state === 'accepted' ? 200 : attempt.state === 'rejected' ? 422 : 202 };
  };
  if (!claimed.claimed) return result(claimed);
  let providerStarted = false;
  const sendFetch = (input, init) => { providerStarted = true; return fetchImpl(input, { ...init, signal: globalThis.AbortSignal.timeout(15000) }); };
  let knownEntry = null;
  try {
    if (customMessage && !windowOpen) throw new Error('لا يمكن إرسال النص الحر خارج نافذة 24 ساعة.');
    graphResponse = await callWhatsAppGraphApi(settings, transport, sendFetch);
    const waMessageId = String(graphResponse?.messages?.[0]?.id || '').trim();
    if (!waMessageId) throw new Error('Provider message identity unavailable');
    knownEntry = { waMessageId, phoneNumberId: settings.phoneNumberId, to: normalizedRecipient, contactName: customerName,
      type: deliveryMode, body: sentBody, orderId, requestNumber, providerResponse: graphResponse };
    const attempt = await database.finishSend(claimed.id, token, 'accepted', knownEntry);
    return result(attempt);
  } catch (error) {
    const state = providerStarted ? 'unknown' : 'rejected';
    let attempt = { ...claimed, state };
    try { attempt = await database.finishSend(claimed.id, token, state, knownEntry); }
    catch { console.warn('whatsapp_attempt_persistence_pending', { attemptId: claimed.id }); }
    return result(attempt, providerStarted ? 'نتيجة الإرسال غير مؤكدة؛ لن يعاد الإرسال آليًا.' : error.message);
  }
}

export async function getOrderWhatsAppChat(env, order) {
  const settings = readWhatsAppSettingsFromEnv(env);
  const recipientPhone = order?.whatsapp_phone || order?.whatsappPhone || order?.phone || "";
  const normalizedRecipient = normalizeWhatsAppRecipient(recipientPhone);

  return {
    available: Boolean(normalizedRecipient),
    configured: isWhatsAppCloudConfigured(settings),
    recipientPhone: normalizedRecipient,
    customerName: String(order?.customer_name || order?.customerName || "").trim(),
    requestNumber: String(order?.request_number || order?.requestNumber || "").trim(),
    serviceWindowOpen: normalizedRecipient ? await hasOpenCustomerServiceWindow(env, normalizedRecipient) : false,
    defaultTemplateName: settings.defaultTemplateName,
    messages: normalizedRecipient ? await listOrderWhatsAppMessages(env, order) : [],
  };
}
