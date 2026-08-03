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

export async function listWhatsAppMessagesForRecipient(env, recipientPhone, limit = 100) {
  const normalized = normalizeWhatsAppRecipient(recipientPhone);
  if (!normalized) {
    return [];
  }

  const result = await env.DB.prepare(
    `SELECT id, wa_message_id, direction, from_phone, to_phone, contact_name, message_type, body, status,
            service_order_id, request_number, created_at, updated_at
     FROM whatsapp_messages
     WHERE from_phone = ? OR to_phone = ?
     ORDER BY datetime(created_at) ASC, id ASC
     LIMIT ?`
  )
    .bind(normalized, normalized, Math.max(1, Math.min(Number(limit) || 100, 200)))
    .all();

  return (result?.results || []).map(mapWhatsAppRow);
}

export async function hasOpenCustomerServiceWindow(env, recipientPhone) {
  const normalized = normalizeWhatsAppRecipient(recipientPhone);
  if (!normalized) {
    return false;
  }

  const row = await env.DB.prepare(
    `SELECT created_at
     FROM whatsapp_messages
     WHERE direction = 'inbound' AND from_phone = ?
     ORDER BY datetime(created_at) DESC, id DESC
     LIMIT 1`
  )
    .bind(normalized)
    .first();

  if (!row?.created_at) {
    return false;
  }

  const lastInboundMs = Date.parse(String(row.created_at));
  if (!Number.isFinite(lastInboundMs)) {
    return false;
  }

  return Date.now() - lastInboundMs <= 24 * 60 * 60 * 1000;
}

async function insertWhatsAppMessage(env, entry = {}) {
  await env.DB.prepare(
    `INSERT INTO whatsapp_messages (
      wa_message_id, direction, from_phone, to_phone, contact_name, message_type, body, status,
      service_order_id, request_number, phone_number_id, raw_json, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`
  )
    .bind(
      String(entry.waMessageId || ""),
      String(entry.direction || ""),
      String(entry.fromPhone || ""),
      String(entry.toPhone || ""),
      String(entry.contactName || ""),
      String(entry.messageType || "text"),
      String(entry.body || ""),
      String(entry.status || ""),
      entry.serviceOrderId ? Number(entry.serviceOrderId) : null,
      String(entry.requestNumber || ""),
      String(entry.phoneNumberId || ""),
      JSON.stringify(entry.raw || {})
    )
    .run();
}

async function updateWhatsAppMessageStatus(env, waMessageId, status) {
  if (!waMessageId) {
    return;
  }

  await env.DB.prepare(
    `UPDATE whatsapp_messages
     SET status = ?, updated_at = CURRENT_TIMESTAMP
     WHERE wa_message_id = ?`
  )
    .bind(String(status || ""), String(waMessageId))
    .run();
}

export async function findLatestServiceOrderByWhatsAppPhone(env, recipientPhone) {
  const normalizedRecipient = normalizeWhatsAppRecipient(recipientPhone);
  if (!normalizedRecipient) {
    return null;
  }

  const localRecipient = normalizedRecipient.startsWith("966")
    ? `0${normalizedRecipient.slice(3)}`
    : normalizedRecipient;

  const row = await env.DB.prepare(
    `SELECT id, customer_name, request_number, phone, whatsapp_phone
     FROM service_orders
     WHERE REPLACE(REPLACE(REPLACE(whatsapp_phone, ' ', ''), '-', ''), '+', '') IN (?, ?, ?)
        OR REPLACE(REPLACE(REPLACE(phone, ' ', ''), '-', ''), '+', '') IN (?, ?, ?)
     ORDER BY id DESC
     LIMIT 1`
  )
    .bind(
      normalizedRecipient,
      localRecipient,
      digitsOnly(recipientPhone),
      normalizedRecipient,
      localRecipient,
      digitsOnly(recipientPhone)
    )
    .first();

  return row || null;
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
  const incomingMessages = extractIncomingWhatsAppMessages(payload);
  const statusUpdates = extractWhatsAppStatuses(payload);
  let storedInbound = 0;
  let updatedStatuses = 0;

  for (const message of incomingMessages) {
    const matchedOrder = await findLatestServiceOrderByWhatsAppPhone(env, message.from);
    await insertWhatsAppMessage(env, {
      waMessageId: message.messageId,
      direction: "inbound",
      fromPhone: normalizeWhatsAppRecipient(message.from),
      toPhone: "",
      contactName: message.contactName,
      messageType: message.type || "text",
      body: message.text,
      status: "received",
      serviceOrderId: matchedOrder?.id || null,
      requestNumber: matchedOrder?.request_number || "",
      phoneNumberId: message.phoneNumberId,
      raw: message,
    });
    storedInbound += 1;
  }

  for (const status of statusUpdates) {
    await updateWhatsAppMessageStatus(env, status.messageId, status.status);
    updatedStatuses += 1;
  }

  return {
    incomingCount: incomingMessages.length,
    storedInbound,
    statusCount: statusUpdates.length,
    updatedStatuses,
  };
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

export async function sendOrderWhatsAppMessage(env, order, options = {}, fetchImpl = fetch) {
  const settings = readWhatsAppSettingsFromEnv(env);
  if (!isWhatsAppCloudConfigured(settings)) {
    throw new Error("WhatsApp Cloud API is not configured on the server.");
  }

  const recipientPhone = order?.whatsapp_phone || order?.whatsappPhone || order?.phone || "";
  const normalizedRecipient = normalizeWhatsAppRecipient(recipientPhone);
  if (!normalizedRecipient) {
    throw new Error("This order does not have a valid customer WhatsApp phone.");
  }

  const customMessage = String(options.message || "").trim();
  const mode = String(options.mode || "").trim().toLowerCase();
  const customerName = String(order?.customer_name || order?.customerName || "عميلنا").trim() || "عميلنا";
  const requestNumber = String(order?.request_number || order?.requestNumber || order?.soId || "").trim();

  let graphResponse;
  let deliveryMode = "text";
  let sentBody = customMessage;

  if (customMessage) {
    const windowOpen = await hasOpenCustomerServiceWindow(env, normalizedRecipient);
    if (!windowOpen) {
      throw new Error(
        "لا يمكن إرسال رسالة نصية حرة خارج نافذة 24 ساعة. اطلب من العميل الرد أولاً، أو أنشئ قالباً معتمداً في WhatsApp Manager."
      );
    }
    graphResponse = await sendWhatsAppTextMessage(settings, normalizedRecipient, customMessage, fetchImpl);
  } else if (mode === "reminder" || mode === "template") {
    deliveryMode = "template";
    sentBody = `تذكير بخصوص الطلب ${requestNumber || "—"}`;
    graphResponse = await sendWhatsAppTemplateMessage(settings, normalizedRecipient, {
      templateName: options.templateName,
      languageCode: options.templateLanguage,
      bodyParameters: options.templateParameters || [customerName, requestNumber || "—"],
    }, fetchImpl);
  } else {
    const windowOpen = await hasOpenCustomerServiceWindow(env, normalizedRecipient);
    if (windowOpen) {
      sentBody = `مرحباً ${customerName}، بخصوص طلبكم رقم ${requestNumber || "—"}.`;
      graphResponse = await sendWhatsAppTextMessage(settings, normalizedRecipient, sentBody, fetchImpl);
    } else {
      deliveryMode = "template";
      sentBody = `تذكير بخصوص الطلب ${requestNumber || "—"}`;
      graphResponse = await sendWhatsAppTemplateMessage(settings, normalizedRecipient, {
        templateName: options.templateName,
        languageCode: options.templateLanguage,
        bodyParameters: [customerName, requestNumber || "—"],
      }, fetchImpl);
    }
  }

  const waMessageId = String(graphResponse?.messages?.[0]?.id || "").trim();
  await insertWhatsAppMessage(env, {
    waMessageId,
    direction: "outbound",
    fromPhone: "",
    toPhone: normalizedRecipient,
    contactName: customerName,
    messageType: deliveryMode,
    body: sentBody,
    status: "sent",
    serviceOrderId: Number(order?.id || 0) || null,
    requestNumber,
    phoneNumberId: settings.phoneNumberId,
    raw: graphResponse,
  });

  const messages = await listWhatsAppMessagesForRecipient(env, normalizedRecipient);
  return {
    available: true,
    deliveryMode,
    waMessageId,
    recipientPhone: normalizedRecipient,
    messages,
    graphResponse,
  };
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
    messages: normalizedRecipient ? await listWhatsAppMessagesForRecipient(env, normalizedRecipient) : [],
  };
}
