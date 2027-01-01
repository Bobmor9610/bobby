import React from 'react';
import WorkSiteReadiness from './WorkSiteReadiness';
import { workProjectsApi } from '../../services/workProjectsApi';
import { click, renderAt, type } from './testUtils';

// CRA's Jest cannot resolve react-router-dom v7's `react-router/dom` export.
jest.mock('react-router-dom', () => {
  const { TextDecoder, TextEncoder } = jest.requireActual('util');
  Object.assign(global, { TextDecoder, TextEncoder });
  return jest.requireActual('react-router');
});
jest.mock('../../services/workProjectsApi', () => ({
  ...jest.requireActual('../../services/workProjectsApi'),
  workProjectsApi: { setReadiness: jest.fn(), setReadinessOverride: jest.fn() },
}));

const REQUEST_ID = /^[A-Za-z0-9_-]{8,100}$/;
const KEYS = ['access_confirmed', 'install_date_agreed', 'ac_delivered', 'qty_available', 'location_understood',
  'removal_permitted', 'materials_available', 'no_blocking_issue'];
const DERIVED = ['ac_delivered', 'no_blocking_issue'];
const MANDATORY = ['access_confirmed', 'install_date_agreed', 'ac_delivered', 'qty_available', 'no_blocking_issue'];
const STATES = { access_confirmed: 'ok', install_date_agreed: 'missing', no_blocking_issue: 'ok' };
const READINESS = {
  conditions: KEYS.map((key) => ({
    key, state: STATES[key] || 'not_checked', source: DERIVED.includes(key) ? 'derived' : 'manual', mandatory: MANDATORY.includes(key),
  })),
  ready: false,
  blocked: true,
  missing: ['install_date_agreed'],
  unchecked: ['ac_delivered', 'qty_available'],
  override: null,
};

const open = async (props = {}) => {
  const onChanged = jest.fn();
  const view = await renderAt('/', (
    <WorkSiteReadiness canOverride onChanged={onChanged} projectId={7} readiness={READINESS} site={{ id: 51 }} {...props} />
  ));
  const rows = () => Array.from(view.container.querySelectorAll('.work-readiness li'));
  return {
    ...view,
    onChanged,
    rows,
    row: (label) => rows().find((item) => item.querySelector('b').textContent === label),
    button: (text, root = view.container) => Array.from(root.querySelectorAll('button')).find((b) => b.textContent === text),
    dialog: () => view.container.querySelector('[role="dialog"]'),
    text: () => view.container.textContent,
  };
};

beforeEach(() => {
  Object.values(workProjectsApi).forEach((fn) => fn.mockReset());
  workProjectsApi.setReadiness.mockResolvedValue({ sites: [] });
  workProjectsApi.setReadinessOverride.mockResolvedValue({});
});
afterEach(() => { document.body.innerHTML = ''; });

it('shows the eight conditions in order with their state, the mandatory mark and the summary', async () => {
  const view = await open();
  expect(view.rows().map((item) => item.querySelector('b').textContent)).toEqual([
    'الدخول مؤكد', 'الموعد متفق عليه', 'التوريد كامل', 'الكمية المطلوبة متوفرة', 'مكان التركيب واضح', 'إذن فك القديم',
    'المواد متوفرة', 'لا يوجد عائق',
  ]);
  expect(view.row('الموعد متفق عليه').querySelector('.work-pill').textContent).toBe('ناقص');
  expect(view.row('الموعد متفق عليه').textContent).toContain('إلزامي');
  expect(view.row('إذن فك القديم').textContent).not.toContain('إلزامي');
  expect(view.text()).toContain('ينقصه: الموعد متفق عليه');
  expect(view.text()).toContain('لم يُفحص: التوريد كامل، الكمية المطلوبة متوفرة');
  await view.unmount();
});

it('says ready when the server says so', async () => {
  const view = await open({ readiness: { ...READINESS, ready: true, blocked: false, missing: [], unchecked: [] } });
  expect(view.container.querySelector('.work-readiness-summary').textContent).toBe('جاهز');
  await view.unmount();
});

it('sets a manual condition for this site and reloads', async () => {
  const view = await open();
  await click(view.button('ناقص', view.row('إذن فك القديم')));
  expect(workProjectsApi.setReadiness).toHaveBeenCalledWith(7, [51], { removal_permitted: 'missing' }, '',
    { clientRequestId: expect.stringMatching(REQUEST_ID) });
  expect(view.onChanged).toHaveBeenCalled();
  await view.unmount();
});

it('offers no buttons on derived conditions and says what computes them', async () => {
  const view = await open();
  expect(view.row('التوريد كامل').querySelectorAll('button')).toHaveLength(0);
  expect(view.row('التوريد كامل').textContent).toContain('يُحسب من التوريد');
  expect(view.row('لا يوجد عائق').querySelectorAll('button')).toHaveLength(0);
  expect(view.row('لا يوجد عائق').textContent).toContain('يُحسب من العوائق');
  expect(view.row('المواد متوفرة').querySelectorAll('button')).toHaveLength(3);
  await view.unmount();
});

it('refuses an empty override reason, then saves the reason', async () => {
  const view = await open();
  await click(view.button('تجاوز بسبب'));
  await click(view.button('تأكيد', view.dialog()));
  expect(view.dialog().textContent).toContain('السبب مطلوب.');
  expect(workProjectsApi.setReadinessOverride).not.toHaveBeenCalled();
  await type(view.dialog().querySelector('textarea'), ' وافقت الإدارة ');
  await click(view.button('تأكيد', view.dialog()));
  expect(workProjectsApi.setReadinessOverride).toHaveBeenCalledWith(51, 'وافقت الإدارة',
    { clientRequestId: expect.stringMatching(REQUEST_ID) });
  expect(view.dialog()).toBeNull();
  await view.unmount();
});

it('shows a set override and clears it with a null reason', async () => {
  const view = await open({ readiness: { ...READINESS, ready: true, blocked: false,
    override: { reason: 'وافقت الإدارة', byName: 'سامي', at: '2027-01-05T07:30:00Z' } } });
  expect(view.text()).toContain('تجاوز: وافقت الإدارة');
  expect(view.text()).toContain('سامي');
  await click(view.button('إلغاء التجاوز'));
  expect(workProjectsApi.setReadinessOverride).toHaveBeenCalledWith(51, null, expect.anything());
  await view.unmount();
});

it('hides the override from those who cannot and every write when read only', async () => {
  const noOverride = await open({ canOverride: false });
  expect(noOverride.button('تجاوز بسبب')).toBeUndefined();
  await noOverride.unmount();
  const readOnly = await open({ readOnly: true });
  expect(readOnly.container.querySelectorAll('button')).toHaveLength(0);
  await readOnly.unmount();
});

it('shows the Arabic conflict message, reloads, and repeats the id of an identical retry', async () => {
  workProjectsApi.setReadiness.mockRejectedValueOnce({ response: { status: 503, data: { code: 'WORK_UNAVAILABLE' } } })
    .mockRejectedValue({ response: { status: 409, data: { code: 'WORK_REQUEST_CONFLICT' } } });
  const view = await open();
  await click(view.button('متحقق', view.row('المواد متوفرة')));
  expect(view.onChanged).not.toHaveBeenCalled();
  await click(view.button('متحقق', view.row('المواد متوفرة')));
  const [first, second] = workProjectsApi.setReadiness.mock.calls;
  expect(second[4].clientRequestId).toBe(first[4].clientRequestId);
  expect(view.container.querySelector('[role="alert"]').textContent).toContain('عدّل شخص آخر');
  expect(view.onChanged).toHaveBeenCalled();
  await view.unmount();
});
