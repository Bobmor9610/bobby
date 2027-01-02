import apiClient from './api';

// Work projects (design 2026-12-31). The server re-validates everything here: the draft rules mirror
// edge-api/src/services/workProjectsInput.js and the codes come from workProjectsService.js.

export const SITE_STATUS_LABELS = Object.freeze({
  new: 'جديد',
  ready: 'جاهز',
  planned: 'مخطط',
  in_progress: 'قيد التنفيذ',
  installed: 'مركّب',
  cancelled: 'ملغى',
  closed: 'مغلق',
});

// The keys of 20270101121000_work_projects_readiness_commands.sql, in the order the screens show them.
export const READINESS_LABELS = Object.freeze({
  access_confirmed: 'الدخول مؤكد',
  install_date_agreed: 'الموعد متفق عليه',
  ac_delivered: 'التوريد كامل',
  qty_available: 'الكمية المطلوبة متوفرة',
  location_understood: 'مكان التركيب واضح',
  removal_permitted: 'إذن فك القديم',
  materials_available: 'المواد متوفرة',
  no_blocking_issue: 'لا يوجد عائق',
});
export const READINESS_STATE_LABELS = Object.freeze({ not_checked: 'لم يُفحص', ok: 'متحقق', missing: 'ناقص', n_a: 'لا ينطبق' });
export const DELIVERY_STATUS_LABELS = Object.freeze({
  scheduled: 'مجدول',
  in_transit: 'في الطريق',
  delivered: 'تم التوريد',
  partial: 'توريد جزئي',
  problem: 'مشكلة',
  cancelled: 'ملغى',
});

export const PLAN_STATUS_LABELS = Object.freeze({ draft: 'مسودة', approved: 'معتمد', withdrawn: 'مسحوب' });
export const PLAN_WARNING_LABELS = Object.freeze({
  over_capacity: 'فوق طاقة الفريق',
  not_ready: 'الموقع غير جاهز',
  blocked: 'ينقص الموقع شرط إلزامي',
  over_remaining: 'الكمية أكبر من المتبقي',
});

const ERROR_MESSAGES = Object.freeze({
  WORK_DISABLED: 'قسم المشاريع غير مفعّل في هذه البيئة.',
  WORK_ACTOR_INVALID: 'لا تملك صلاحية هذا الإجراء.',
  WORK_NOT_FOUND: 'العنصر المطلوب غير موجود.',
  WORK_INPUT_INVALID: 'البيانات غير صالحة. راجع الحقول ثم أعد المحاولة.',
  WORK_PAYLOAD_TOO_LARGE: 'الملف أو البيانات أكبر من الحد المسموح.',
  WORK_CONTENT_TYPE_REQUIRED: 'صيغة الطلب غير مدعومة.',
  WORK_SITE_CODE_TAKEN: 'رمز الموقع مستخدم في هذا المشروع.',
  WORK_QTY_BELOW_INSTALLED: 'لا يمكن أن تقل الكمية عن المركّب فعلاً',
  WORK_SITE_NOT_OPEN: 'الموقع ملغى أو مغلق، ولا يقبل هذا التعديل.',
  WORK_PROJECT_NOT_ACTIVE: 'لا يمكن تنفيذ الإجراء على هذا المشروع في حالته الحالية',
  WORK_REQUEST_CONFLICT: 'عدّل شخص آخر هذه البيانات، وتم تحديثها',
  WORK_TEAM_EXISTS: 'مدير الفنيين مضاف لهذا المشروع من قبل.',
  WORK_DELIVERY_STATUS_INVALID: 'لا يمكن نقل التوريد إلى هذه الحالة.',
  WORK_PLAN_QTY_EXCEEDED: 'الكمية أكبر من المتبقي للتخطيط في هذا الموقع.',
  WORK_PLAN_STATUS_INVALID: 'لا يمكن تنفيذ هذا على المهمة بحالتها الحالية.',
  WORK_TEAM_HAS_PLAN: 'للفريق مهام قادمة؛ اسحبها أو انقلها أولاً.',
  WORK_UNAVAILABLE: 'الخدمة غير متاحة حاليًا. حاول بعد قليل.',
});

// WorkSiteForm keeps what was typed and does not reload after a conflict, so it asks for a refresh.
export const SITE_FORM_CONFLICT_MESSAGE = 'عدّل شخص آخر هذا الموقع، حدّث الصفحة';

// The server message is a code or English developer text, except for Arabic database details
// (for example the number of unfinished sites), which are shown after the text.
export const workProjectsErrorMessage = (error) => {
  const data = error?.response?.data || {};
  const known = ERROR_MESSAGES[data.code];
  const detail = /[\u0600-\u06FF]/.test(data.message || '') ? data.message : '';
  if (known) return detail ? `${known}: ${detail}` : known;
  return detail || 'تعذر تنفيذ الطلب.';
};

// Sent as clientRequestId: the server runs a command once per id (8 to 100 of [A-Za-z0-9_-]).
// To retry the same command, pass the same id in the method's `{ clientRequestId }` option.
export const newRequestId = () => window.crypto?.randomUUID?.()
  || `work-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;

// The UI sends the typed number only (phoneDisplay); the server normalizes it. phoneE164 is kept
// for a stored contact that has no typed text, so saving it does not erase the number.
const withTypedPhones = (site) => (Array.isArray(site?.contacts)
  ? {
    ...site,
    contacts: site.contacts.map(({ phoneE164, ...contact }) => (
      typeof contact.phoneDisplay === 'string' || phoneE164 === undefined ? contact : { ...contact, phoneE164 }
    )),
  }
  : site);

export function createWorkProjectsApi(client = apiClient) {
  const projectPath = (projectId) => `/work-projects/${encodeURIComponent(projectId)}`;
  const sitePath = (siteId) => `/work-sites/${encodeURIComponent(siteId)}`;
  const teamPath = (teamId) => `/work-teams/${encodeURIComponent(teamId)}`;
  const planItemPath = (itemId) => `/work-plan-items/${encodeURIComponent(itemId)}`;
  const read = async (path) => (await client.get(path)).data;
  const write = async (verb, path, body, { clientRequestId } = {}) =>
    (await client[verb](path, { ...body, clientRequestId: clientRequestId || newRequestId() })).data;

  return {
    status: () => read('/work-projects/status'),
    list: () => read('/work-projects'),
    create: (body, options) => write('post', '/work-projects', body, options),
    read: (projectId) => read(projectPath(projectId)),
    cancel: (projectId, reason, options) => write('post', `${projectPath(projectId)}/cancel`, { reason }, options),
    complete: (projectId, options) => write('post', `${projectPath(projectId)}/complete`, {}, options),
    addAreas: (projectId, names, options) => write('post', `${projectPath(projectId)}/areas`, { names }, options),
    listSites: (projectId) => read(`${projectPath(projectId)}/sites`),
    addSites: (projectId, sites, source, options) =>
      write('post', `${projectPath(projectId)}/sites`, { sites: sites.map(withTypedPhones), source }, options),
    previewImport: async (projectId, file) => {
      const body = new FormData();
      body.append('file', file);
      // Without this the client's JSON default would replace the multipart boundary.
      return (await client.post(`${projectPath(projectId)}/site-imports/preview`, body,
        { headers: { 'Content-Type': undefined } })).data;
    },
    readSite: (siteId) => read(sitePath(siteId)),
    updateSite: (siteId, expectedVersion, changes, options) =>
      write('patch', sitePath(siteId), { expectedVersion, changes: withTypedPhones(changes) }, options),
    // expectedVersion is the site version the client saw last; the result's siteVersion is the next one.
    setLine: (siteId, expectedVersion, equipmentTypeCode, plannedQty, reason, options) =>
      write('post', `${sitePath(siteId)}/lines`, { expectedVersion, equipmentTypeCode, plannedQty, reason }, options),
    cancelSite: (siteId, reason, options) => write('post', `${sitePath(siteId)}/cancel`, { reason }, options),
    restoreSite: (siteId, reason, options) => write('post', `${sitePath(siteId)}/restore`, { reason }, options),
    setReadiness: (projectId, siteIds, conditions, note, options) =>
      write('post', `${projectPath(projectId)}/readiness`, { siteIds, conditions, note }, options),
    // A null reason clears the override.
    setReadinessOverride: (siteId, reason, options) =>
      write('post', `${sitePath(siteId)}/readiness-override`, { reason }, options),
    updateSettings: (projectId, body, options) => write('patch', `${projectPath(projectId)}/settings`, body, options),
    listTeams: (projectId) => read(`${projectPath(projectId)}/teams`),
    teamCandidates: (projectId) => read(`${projectPath(projectId)}/team-candidates`),
    addTeam: (projectId, body, options) => write('post', `${projectPath(projectId)}/teams`, body, options),
    updateTeam: (teamId, body, options) => write('patch', teamPath(teamId), body, options),
    setTeamActive: (teamId, body, options) => write('post', `${teamPath(teamId)}/active`, body, options),
    listDeliveries: (projectId, status) => read(
      `${projectPath(projectId)}/deliveries${status ? `?status=${encodeURIComponent(status)}` : ''}`,
    ),
    addDelivery: (siteId, body, options) => write('post', `${sitePath(siteId)}/deliveries`, body, options),
    updateDelivery: (deliveryId, body, options) =>
      write('patch', `/work-deliveries/${encodeURIComponent(deliveryId)}`, body, options),
    // Without `from` the server starts at the project's today.
    readPlan: (projectId, from, days) => {
      const query = new URLSearchParams();
      if (from) query.set('from', from);
      if (days) query.set('days', days);
      const text = query.toString();
      return read(`${projectPath(projectId)}/plan${text ? `?${text}` : ''}`);
    },
    createPlanItem: (projectId, body, options) => write('post', `${projectPath(projectId)}/plan/items`, body, options),
    updatePlanItem: (itemId, body, options) => write('patch', planItemPath(itemId), body, options),
    movePlanItem: (itemId, body, options) => write('post', `${planItemPath(itemId)}/move`, body, options),
    withdrawPlanItem: (itemId, body, options) => write('post', `${planItemPath(itemId)}/withdraw`, body, options),
    suggestPlan: (projectId, body, options) => write('post', `${projectPath(projectId)}/plan/suggest`, body, options),
    approvePlan: (projectId, body, options) => write('post', `${projectPath(projectId)}/plan/approve`, body, options),
  };
}

export const workProjectsApi = createWorkProjectsApi();

const SITE_TYPES = ['school', 'building', 'other'];
const PRECISIONS = ['exact', 'approximate', 'unknown'];
const PHONE_E164 = /^\+966(5\d{8}|1\d{8})$|^\+(?!966)[1-9]\d{7,14}$/;

// Arabic-Indic and Persian digits to 0-9, without the direction marks of copied Arabic text.
const plainDigits = (value) => value
  .replace(/[\u061C\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
  .replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (digit) => String(digit.charCodeAt(0) & 0xF))
  .trim();

// eslint-disable-next-line no-control-regex
const clean = (value) => value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim();

const isBlank = (value) => value === undefined || value === null || (typeof value === 'string' && !value.trim());

const isPhone = (text) => {
  const digits = plainDigits(text).replace(/[\s-]/g, '').replace(/^00/, '+');
  if (!digits) return true;
  if (/^0?(5\d{8}|1\d{8})$|^\+?966(5\d{8}|1\d{8})$/.test(digits)) return true;
  return PHONE_E164.test(digits);
};

const isCoordinate = (value, limit) => {
  let number = value;
  if (typeof value === 'string') {
    const text = plainDigits(value).replace('\u066B', '.');
    number = /^-?\d+(\.\d+)?$/.test(text) ? Number(text) : NaN;
  }
  return Number.isFinite(number) && Math.abs(number) <= limit;
};

const quantityOf = (value) => {
  let number = value;
  if (typeof value === 'string') {
    const text = plainDigits(value);
    number = /^\d+$/.test(text) ? Number(text) : NaN;
  }
  return Number.isInteger(number) && number >= 0 && number <= 999999 ? number : null;
};

// Returns [{ field, message }]; empty when the server will accept the shape of the draft.
// areaId must already be a number (convert the value of a <select> before this).
export function validateSiteDraft(draft, equipmentCodes) {
  const problems = [];
  const add = (field, message) => problems.push({ field, message });
  const text = (field, value, label, max, required = false) => {
    if (value !== undefined && value !== null && typeof value !== 'string') add(field, `${label} غير صالح.`);
    else if (required && !clean(value || '')) add(field, `${label} مطلوب.`);
    else if ([...clean(value || '')].length > max) add(field, `${label}: الحد الأقصى ${max} حرف.`);
  };

  if (!Number.isSafeInteger(draft?.areaId) || draft.areaId <= 0) add('areaId', 'اختر المنطقة.');
  if (!SITE_TYPES.includes(draft?.siteType)) add('siteType', 'اختر نوع الموقع.');
  const siteCode = typeof draft?.siteCode === 'string' ? plainDigits(draft.siteCode) : draft?.siteCode;
  text('siteCode', siteCode, 'رمز الموقع', 40);
  text('name', draft?.name, 'اسم الموقع', 200, true);
  text('address', draft?.address, 'العنوان', 500);

  const { latitude, longitude } = draft || {};
  if (!isBlank(latitude) && !isCoordinate(latitude, 90)) add('latitude', 'خط العرض غير صالح.');
  if (!isBlank(longitude) && !isCoordinate(longitude, 180)) add('longitude', 'خط الطول غير صالح.');
  if (isBlank(latitude) !== isBlank(longitude)) {
    add(isBlank(latitude) ? 'latitude' : 'longitude', 'أدخل خط العرض وخط الطول معًا.');
  }

  if (!PRECISIONS.includes(draft?.locationPrecision ?? 'unknown')) add('locationPrecision', 'اختر دقة الموقع.');
  text('workWindow', draft?.workWindow, 'وقت العمل', 120);
  text('notes', draft?.notes, 'الملاحظات', 2000);

  const contacts = draft?.contacts ?? [];
  if (!Array.isArray(contacts) || contacts.length > 20) add('contacts', 'الحد الأقصى 20 جهة اتصال.');
  else {
    contacts.forEach((contact, index) => {
      const at = `contacts.${index}`;
      text(`${at}.roleLabel`, contact?.roleLabel, 'صفة جهة الاتصال', 60, true);
      text(`${at}.name`, contact?.name, 'اسم جهة الاتصال', 120);
      // As on the server, the typed number wins over the stored one.
      const phone = isBlank(contact?.phoneDisplay) ? contact?.phoneE164 : contact.phoneDisplay;
      if (!isBlank(phone) && (typeof phone !== 'string' || [...clean(phone)].length > 40 || !isPhone(phone))) {
        add(`${at}.phoneDisplay`, 'رقم الجوال أو الهاتف غير صحيح.');
      }
    });
  }

  const lines = Array.isArray(draft?.lines) ? draft.lines : [];
  const seen = new Set();
  let hasQuantity = false;
  lines.forEach((line, index) => {
    const code = line?.equipmentTypeCode;
    if (!equipmentCodes.includes(code) || seen.has(code)) add(`lines.${index}.equipmentTypeCode`, 'نوع المكيف غير صالح أو مكرر.');
    seen.add(code);
    const quantity = quantityOf(line?.plannedQty);
    if (quantity === null) add(`lines.${index}.plannedQty`, 'الكمية رقم صحيح من 0 إلى 999999.');
    else if (quantity > 0) hasQuantity = true;
  });
  if (!hasQuantity) add('lines', 'أدخل كمية أكبر من صفر لنوع واحد على الأقل.');

  return problems;
}
