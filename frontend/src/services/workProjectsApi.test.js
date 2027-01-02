import {
  createWorkProjectsApi,
  DELIVERY_STATUS_LABELS,
  newRequestId,
  PLAN_STATUS_LABELS,
  PLAN_WARNING_LABELS,
  READINESS_LABELS,
  READINESS_STATE_LABELS,
  SITE_STATUS_LABELS,
  validateSiteDraft,
  workProjectsErrorMessage,
} from './workProjectsApi';

const REQUEST_ID = /^[A-Za-z0-9_-]{8,100}$/;

const fakeClient = () => {
  const reply = () => jest.fn().mockResolvedValue({ data: { ok: true } });
  return { get: reply(), post: reply(), patch: reply() };
};

const draft = (overrides = {}) => ({
  areaId: 3,
  siteType: 'school',
  name: 'مدرسة النور',
  contacts: [{ roleLabel: 'المدير', name: 'أحمد', phoneDisplay: '0501234567' }],
  lines: [{ equipmentTypeCode: 'split', plannedQty: 4 }, { equipmentTypeCode: 'window', plannedQty: 0 }],
  ...overrides,
});
const codes = ['split', 'window'];
const fields = (value) => validateSiteDraft(value, codes).map((problem) => problem.field);

describe('work projects client reads', () => {
  it.each([
    ['status', [], '/work-projects/status'],
    ['list', [], '/work-projects'],
    ['read', [7], '/work-projects/7'],
    ['listSites', [7], '/work-projects/7/sites'],
    ['readSite', [9], '/work-sites/9'],
    ['listTeams', [7], '/work-projects/7/teams'],
    ['teamCandidates', [7], '/work-projects/7/team-candidates'],
    ['listDeliveries', [7], '/work-projects/7/deliveries'],
    ['listDeliveries', [7, 'problem'], '/work-projects/7/deliveries?status=problem'],
    ['readPlan', [7, '2027-01-05', 7], '/work-projects/7/plan?from=2027-01-05&days=7'],
    ['readPlan', [7, null, 7], '/work-projects/7/plan?days=7'],
    ['readPlan', [7], '/work-projects/7/plan'],
  ])('%s gets %s and returns the body', async (method, args, path) => {
    const client = fakeClient();
    await expect(createWorkProjectsApi(client)[method](...args)).resolves.toEqual({ ok: true });
    expect(client.get).toHaveBeenCalledWith(path);
  });

  it('uploads the workbook as the only multipart field, without a request id', async () => {
    const client = fakeClient();
    const file = new File(['x'], 'sites.xlsx');
    await createWorkProjectsApi(client).previewImport(7, file);
    const [path, body, config] = client.post.mock.calls[0];
    expect(path).toBe('/work-projects/7/site-imports/preview');
    expect([...body.keys()]).toEqual(['file']);
    expect(body.get('file').name).toBe('sites.xlsx');
    expect(config).toEqual({ headers: { 'Content-Type': undefined } });
  });
});

const site = { name: 'موقع' };
const writes = [
  ['create', [{ name: 'م', areas: ['أ'] }], 'post', '/work-projects', { name: 'م', areas: ['أ'] }],
  ['cancel', [7, 'سبب'], 'post', '/work-projects/7/cancel', { reason: 'سبب' }],
  ['complete', [7], 'post', '/work-projects/7/complete', {}],
  ['addAreas', [7, ['أ']], 'post', '/work-projects/7/areas', { names: ['أ'] }],
  ['addSites', [7, [site], 'excel'], 'post', '/work-projects/7/sites', { sites: [site], source: 'excel' }],
  ['updateSite', [9, 2, { name: 'م' }], 'patch', '/work-sites/9', { expectedVersion: 2, changes: { name: 'م' } }],
  ['setLine', [9, 4, 'split', 5, 'سبب'], 'post', '/work-sites/9/lines', { expectedVersion: 4, equipmentTypeCode: 'split', plannedQty: 5, reason: 'سبب' }],
  ['cancelSite', [9, 'سبب'], 'post', '/work-sites/9/cancel', { reason: 'سبب' }],
  ['restoreSite', [9, 'سبب'], 'post', '/work-sites/9/restore', { reason: 'سبب' }],
  ['setReadiness', [7, [9, 10], { access_confirmed: 'ok' }, ''], 'post', '/work-projects/7/readiness',
    { siteIds: [9, 10], conditions: { access_confirmed: 'ok' }, note: '' }],
  ['setReadinessOverride', [9, 'سبب'], 'post', '/work-sites/9/readiness-override', { reason: 'سبب' }],
  ['setReadinessOverride', [9, null], 'post', '/work-sites/9/readiness-override', { reason: null }],
  ['updateSettings', [7, { expectedVersion: 2, readinessMandatory: [] }], 'patch', '/work-projects/7/settings',
    { expectedVersion: 2, readinessMandatory: [] }],
  ['addTeam', [7, { managerTechnicianId: 4, capacities: { split: 5 } }], 'post', '/work-projects/7/teams',
    { managerTechnicianId: 4, capacities: { split: 5 } }],
  ['updateTeam', [3, { expectedVersion: 1, capacities: { split: null } }], 'patch', '/work-teams/3',
    { expectedVersion: 1, capacities: { split: null } }],
  ['setTeamActive', [3, { expectedVersion: 1, active: false, reason: 'سبب' }], 'post', '/work-teams/3/active',
    { expectedVersion: 1, active: false, reason: 'سبب' }],
  ['addDelivery', [9, { equipmentTypeCode: 'split', qty: 2 }], 'post', '/work-sites/9/deliveries',
    { equipmentTypeCode: 'split', qty: 2 }],
  ['updateDelivery', [5, { expectedVersion: 2, changes: { status: 'in_transit' } }], 'patch', '/work-deliveries/5',
    { expectedVersion: 2, changes: { status: 'in_transit' } }],
  ['createPlanItem', [7, { siteId: 9, teamId: 2, equipmentTypeCode: 'split', workDate: '2027-01-05', qty: 4 }], 'post',
    '/work-projects/7/plan/items', { siteId: 9, teamId: 2, equipmentTypeCode: 'split', workDate: '2027-01-05', qty: 4 }],
  ['updatePlanItem', [11, { expectedVersion: 1, changes: { teamId: 3 } }], 'patch', '/work-plan-items/11',
    { expectedVersion: 1, changes: { teamId: 3 } }],
  ['movePlanItem', [11, { expectedVersion: 2, changes: { qty: 2 }, reason: 'سبب' }], 'post', '/work-plan-items/11/move',
    { expectedVersion: 2, changes: { qty: 2 }, reason: 'سبب' }],
  ['withdrawPlanItem', [11, { expectedVersion: 2 }], 'post', '/work-plan-items/11/withdraw', { expectedVersion: 2 }],
  ['suggestPlan', [7, { fromDate: '2027-01-05', days: 7 }], 'post', '/work-projects/7/plan/suggest',
    { fromDate: '2027-01-05', days: 7 }],
  ['approvePlan', [7, { from: '2027-01-05', to: '2027-01-11' }], 'post', '/work-projects/7/plan/approve',
    { from: '2027-01-05', to: '2027-01-11' }],
];

describe('work projects client writes', () => {
  it.each(writes)('%s sends the body with a new request id', async (method, args, verb, path, body) => {
    const client = fakeClient();
    const api = createWorkProjectsApi(client);
    await expect(api[method](...args)).resolves.toEqual({ ok: true });
    await api[method](...args);
    const [first, second] = client[verb].mock.calls;
    expect(first[0]).toBe(path);
    expect(first[1]).toEqual({ ...body, clientRequestId: expect.stringMatching(REQUEST_ID) });
    expect(second[1].clientRequestId).not.toBe(first[1].clientRequestId);
  });

  it.each(writes)('%s repeats the request id the caller passes', async (method, args, verb, _path, body) => {
    const client = fakeClient();
    await createWorkProjectsApi(client)[method](...args, { clientRequestId: 'retry-0001' });
    expect(client[verb].mock.calls[0][1]).toEqual({ ...body, clientRequestId: 'retry-0001' });
  });

  it('sends the typed phone and leaves phoneE164 to the server', async () => {
    const client = fakeClient();
    const contacts = [
      { roleLabel: 'أ', phoneE164: '+966500000000', phoneDisplay: '0501234567' },
      { roleLabel: 'ب', phoneE164: '+966500000000', phoneDisplay: '' },
      { roleLabel: 'ج', phoneE164: '+966500000000', phoneDisplay: null },
    ];
    const sent = [
      { roleLabel: 'أ', phoneDisplay: '0501234567' },
      { roleLabel: 'ب', phoneDisplay: '' },
      // No typed text stored: the number is kept.
      { roleLabel: 'ج', phoneE164: '+966500000000', phoneDisplay: null },
    ];
    const api = createWorkProjectsApi(client);
    await api.updateSite(9, 1, { contacts });
    await api.addSites(7, [{ name: 'م', contacts }], 'manual');
    expect(client.patch.mock.calls[0][1].changes.contacts).toEqual(sent);
    expect(client.post.mock.calls[0][1].sites[0].contacts).toEqual(sent);
    expect(contacts[0].phoneE164).toBe('+966500000000');
  });
});

describe('request ids', () => {
  const original = window.crypto;
  const setCrypto = (value) => Object.defineProperty(window, 'crypto', { configurable: true, value });
  afterEach(() => setCrypto(original));

  it('uses crypto.randomUUID when the browser has it', () => {
    setCrypto({ randomUUID: () => '3f1c2a9e-8f33-4b3a-9c1d-5e6f7a8b9c0d' });
    expect(newRequestId()).toBe('3f1c2a9e-8f33-4b3a-9c1d-5e6f7a8b9c0d');
  });

  it('falls back to a random id the server accepts', () => {
    setCrypto(undefined);
    const ids = Array.from({ length: 50 }, newRequestId);
    ids.forEach((id) => expect(id).toMatch(REQUEST_ID));
    expect(new Set(ids).size).toBe(50);
  });
});

describe('error messages', () => {
  const failure = (code, message = code) => ({ response: { data: { code, message } } });

  it('has its own Arabic text for every server code', () => {
    const all = ['WORK_DISABLED', 'WORK_ACTOR_INVALID', 'WORK_NOT_FOUND', 'WORK_INPUT_INVALID', 'WORK_PAYLOAD_TOO_LARGE',
      'WORK_CONTENT_TYPE_REQUIRED', 'WORK_SITE_CODE_TAKEN', 'WORK_QTY_BELOW_INSTALLED', 'WORK_SITE_NOT_OPEN',
      'WORK_PROJECT_NOT_ACTIVE', 'WORK_REQUEST_CONFLICT', 'WORK_UNAVAILABLE'];
    const texts = all.map((code) => workProjectsErrorMessage(failure(code)));
    texts.forEach((text) => expect(text).toMatch(/^[^A-Za-z_]*[\u0600-\u06FF][^_]*$/));
    expect(new Set(texts).size).toBe(all.length);
    expect(workProjectsErrorMessage(failure('WORK_QTY_BELOW_INSTALLED'))).toBe('لا يمكن أن تقل الكمية عن المركّب فعلاً');
    expect(workProjectsErrorMessage(failure('WORK_REQUEST_CONFLICT'))).toBe('عدّل شخص آخر هذه البيانات، وتم تحديثها');
  });

  it('adds an Arabic database detail and hides an English one', () => {
    const plain = workProjectsErrorMessage(failure('WORK_PROJECT_NOT_ACTIVE'));
    expect(workProjectsErrorMessage(failure('WORK_PROJECT_NOT_ACTIVE', 'مواقع غير مكتملة: 3')))
      .toBe(`${plain}: مواقع غير مكتملة: 3`);
    expect(workProjectsErrorMessage(failure('WORK_INPUT_INVALID', 'name is required')))
      .toBe(workProjectsErrorMessage(failure('WORK_INPUT_INVALID')));
  });

  it('gives a general Arabic text for anything else', () => {
    expect(workProjectsErrorMessage(new Error('Network Error'))).toBe('تعذر تنفيذ الطلب.');
    expect(workProjectsErrorMessage(undefined)).toBe('تعذر تنفيذ الطلب.');
  });
});

describe('site draft validation', () => {
  it('accepts a minimal valid draft, with Arabic-Indic digits', () => {
    expect(validateSiteDraft(draft(), codes)).toEqual([]);
    expect(validateSiteDraft(draft({
      siteCode: '١٢',
      latitude: '٢٦٫٣',
      longitude: '50.1',
      locationPrecision: 'exact',
      contacts: [{ roleLabel: 'المدير', phoneDisplay: '٠٥٠ ١٢٣-٤٥٦٧' }],
      lines: [{ equipmentTypeCode: 'split', plannedQty: '١٢' }],
    }), codes)).toEqual([]);
  });

  it('flags a missing name, no quantity and a bad phone, in Arabic', () => {
    const problems = validateSiteDraft(draft({
      name: '  ',
      contacts: [{ roleLabel: 'المدير', phoneDisplay: '12345' }],
      lines: [{ equipmentTypeCode: 'split', plannedQty: 0 }],
    }), codes);
    expect(problems.map((problem) => problem.field)).toEqual(['name', 'contacts.0.phoneDisplay', 'lines']);
    problems.forEach((problem) => expect(problem.message).toMatch(/[\u0600-\u06FF]/));
  });

  it.each(['05 0123 4567', '501234567', '966501234567', '00966501234567', '013 123 4567', '131234567', '١٣٨٤٩٠٨٣٦', '+201001234567'])(
    'accepts the phone %s', (phoneDisplay) => {
      expect(fields(draft({ contacts: [{ roleLabel: 'أ', phoneDisplay }] }))).toEqual([]);
    },
  );

  it.each(['+96650123', '0601234567', 'abc', '1234567', '+0123456789'])('refuses the phone %s', (phoneDisplay) => {
    expect(fields(draft({ contacts: [{ roleLabel: 'أ', phoneDisplay }] }))).toEqual(['contacts.0.phoneDisplay']);
  });

  it('mirrors the server limits', () => {
    expect(fields(draft({
      areaId: '3',
      siteType: 'house',
      siteCode: 'x'.repeat(41),
      name: 'x'.repeat(201),
      address: 'x'.repeat(501),
      locationPrecision: 'near',
      workWindow: 'x'.repeat(121),
      notes: 'x'.repeat(2001),
      contacts: [{ roleLabel: '', name: 'x'.repeat(121) }],
    }))).toEqual(['areaId', 'siteType', 'siteCode', 'name', 'address', 'locationPrecision', 'workWindow', 'notes',
      'contacts.0.roleLabel', 'contacts.0.name']);
    expect(fields(draft({ contacts: Array.from({ length: 21 }, () => ({ roleLabel: 'أ' })) }))).toEqual(['contacts']);
  });

  it('checks coordinates as a pair', () => {
    expect(fields(draft({ latitude: 26 }))).toEqual(['longitude']);
    expect(fields(draft({ latitude: 91, longitude: 'x' }))).toEqual(['latitude', 'longitude']);
    expect(fields(draft({ latitude: '', longitude: null }))).toEqual([]);
  });

  it('checks the quantity lines', () => {
    expect(fields(draft({ lines: [{ equipmentTypeCode: 'split', plannedQty: 1.5 }] }))).toEqual(['lines.0.plannedQty', 'lines']);
    expect(fields(draft({ lines: [{ equipmentTypeCode: 'duct', plannedQty: 1 }] }))).toEqual(['lines.0.equipmentTypeCode']);
    expect(fields(draft({ lines: [{ equipmentTypeCode: 'split', plannedQty: 1 }, { equipmentTypeCode: 'split', plannedQty: 1 }] })))
      .toEqual(['lines.1.equipmentTypeCode']);
    expect(fields(draft({ lines: undefined }))).toEqual(['lines']);
  });
});

it('labels every site status', () => {
  expect(SITE_STATUS_LABELS).toEqual({ new: 'جديد', ready: 'جاهز', planned: 'مخطط', in_progress: 'قيد التنفيذ', installed: 'مركّب', cancelled: 'ملغى', closed: 'مغلق' });
});

describe('work projects plan 2 texts', () => {
  it('labels readiness, delivery statuses, the ready site status and the new codes in Arabic', () => {
    expect(SITE_STATUS_LABELS.ready).toBe('جاهز');
    expect(Object.entries(READINESS_LABELS)).toEqual([
      ['access_confirmed', 'الدخول مؤكد'], ['install_date_agreed', 'الموعد متفق عليه'], ['ac_delivered', 'التوريد كامل'],
      ['qty_available', 'الكمية المطلوبة متوفرة'], ['location_understood', 'مكان التركيب واضح'],
      ['removal_permitted', 'إذن فك القديم'], ['materials_available', 'المواد متوفرة'], ['no_blocking_issue', 'لا يوجد عائق'],
    ]);
    expect(READINESS_STATE_LABELS).toEqual({ not_checked: 'لم يُفحص', ok: 'متحقق', missing: 'ناقص', n_a: 'لا ينطبق' });
    expect(DELIVERY_STATUS_LABELS).toEqual({ scheduled: 'مجدول', in_transit: 'في الطريق', delivered: 'تم التوريد',
      partial: 'توريد جزئي', problem: 'مشكلة', cancelled: 'ملغى' });
    expect(workProjectsErrorMessage({ response: { data: { code: 'WORK_TEAM_EXISTS' } } }))
      .toBe('مدير الفنيين مضاف لهذا المشروع من قبل.');
    expect(workProjectsErrorMessage({ response: { data: { code: 'WORK_DELIVERY_STATUS_INVALID' } } }))
      .toBe('لا يمكن نقل التوريد إلى هذه الحالة.');
  });
});

describe('work projects plan 3 texts', () => {
  it('labels plan statuses, warnings and the new codes in Arabic', () => {
    expect(PLAN_STATUS_LABELS).toEqual({ draft: 'مسودة', approved: 'معتمد', withdrawn: 'مسحوب' });
    expect(PLAN_WARNING_LABELS).toEqual({ over_capacity: 'فوق طاقة الفريق', not_ready: 'الموقع غير جاهز',
      blocked: 'ينقص الموقع شرط إلزامي', over_remaining: 'الكمية أكبر من المتبقي' });
    const message = (code) => workProjectsErrorMessage({ response: { data: { code } } });
    expect(message('WORK_PLAN_QTY_EXCEEDED')).toBe('الكمية أكبر من المتبقي للتخطيط في هذا الموقع.');
    expect(message('WORK_PLAN_STATUS_INVALID')).toBe('لا يمكن تنفيذ هذا على المهمة بحالتها الحالية.');
    expect(message('WORK_TEAM_HAS_PLAN')).toBe('للفريق مهام قادمة؛ اسحبها أو انقلها أولاً.');
  });
});
