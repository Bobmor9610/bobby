import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import coreRepository from '../repositories/coreRepository';
import ProjectSchoolForm from './ProjectSchoolForm';

jest.mock('../repositories/coreRepository', () => ({
  __esModule: true,
  default: {
    projects: {
      getSchoolFormOptions: jest.fn(),
      getSchool: jest.fn(),
      createSchool: jest.fn(),
      updateSchool: jest.fn(),
      setSchoolQuantities: jest.fn(),
      deactivateSchool: jest.fn(),
      reactivateSchool: jest.fn(),
    },
  },
}));

const options = {
  equipmentTypes: [{ id: 14, code: 'split', nameAr: 'سبلت', nameEn: 'Split', unitName: 'unit' }],
  areas: [{ id: 16, code: 'QTF', name: 'القطيف', cities: [{ id: 3, cityCode: 'qatif', nameAr: 'القطيف', nameEn: 'Qatif' }] }],
};
const school = {
  id: 902, projectAreaId: 16, projectAreaCityId: 3, siteCode: '55167', siteCodeProvisional: false, version: 2,
  name: 'الابتدائية الخامسة بصفوى', status: 'active', educationOffice: '', address: '', latitude: null, longitude: null,
  contactName: '', contactPhone: '', engineerName: '', engineerPhone: '', supervisorName: '', supervisorPhone: '',
  guardName: '', guardPhone: '', notes: '', stage: 'assigned',
  quantities: [{ equipmentTypeId: 14, units: 13, executedMinimum: 8 }], hasExecution: true,
};

global.IS_REACT_ACT_ENVIRONMENT = true;

let container;
let root;

async function render(props) {
  await act(async () => { root.render(<ProjectSchoolForm projectId={10} lang="ar" onClose={jest.fn()} onSaved={jest.fn()} {...props} />); });
}

function setValue(element, value) {
  const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value').set;
  setter.call(element, value);
  // React listens to "input" for text fields and "change" for selects.
  element.dispatchEvent(new Event('input', { bubbles: true }));
  element.dispatchEvent(new Event('change', { bubbles: true }));
}

beforeEach(() => {
  jest.clearAllMocks();
  // The CRA jsdom environment has no Web Crypto; the form only needs randomUUID.
  Object.defineProperty(window, 'crypto', {
    configurable: true,
    value: { ...(window.crypto || {}), randomUUID: jest.fn(() => '3f1c2a9e-8f33-4b3a-9c1d-5e6f7a8b9c0d') },
  });
  coreRepository.projects.getSchoolFormOptions.mockResolvedValue(options);
  coreRepository.projects.getSchool.mockResolvedValue(school);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

it('creates a school with a reason and quantities', async () => {
  const onSaved = jest.fn();
  coreRepository.projects.createSchool.mockResolvedValue({ siteId: 5, siteCode: '90001', siteCodeProvisional: true, version: 1 });
  await render({ canManageSchools: true, onSaved });
  await act(async () => {
    setValue(container.querySelector('input[name="name"]'), 'مدرسة جديدة');
    setValue(container.querySelector('select[name="projectAreaId"]'), '16');
    setValue(container.querySelector('input[name="quantity-14"]'), '6');
    setValue(container.querySelector('textarea[name="reason"]'), 'إضافة مدرسة معتمدة من العميل');
  });
  await act(async () => { container.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  expect(coreRepository.projects.createSchool).toHaveBeenCalledWith(10, expect.objectContaining({
    name: 'مدرسة جديدة', siteCode: '', projectAreaId: 16, quantities: [{ equipmentTypeId: 14, units: 6 }], reason: 'إضافة مدرسة معتمدة من العميل',
  }), '3f1c2a9e-8f33-4b3a-9c1d-5e6f7a8b9c0d');
  expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ siteId: 5 }));
});

it('hides quantities and deactivation from operations managers', async () => {
  await render({ siteId: 902, canManageSchools: false });
  expect(container.querySelector('input[name="quantity-14"]')).toBeNull();
  expect(container.querySelector('[data-testid="school-deactivate"]')).toBeNull();
  expect(container.querySelector('textarea[name="reason"]')).toBeNull();
});

it('updates details only when quantities are unchanged', async () => {
  coreRepository.projects.updateSchool.mockResolvedValue({ siteId: 902, version: 3 });
  await render({ siteId: 902, canManageSchools: true });
  await act(async () => { setValue(container.querySelector('input[name="contactPhone"]'), '0550000000'); });
  await act(async () => { container.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  expect(coreRepository.projects.updateSchool).toHaveBeenCalledWith(10, 902, expect.objectContaining({ expectedVersion: 2, contactPhone: '0550000000' }), expect.any(String));
  expect(coreRepository.projects.setSchoolQuantities).not.toHaveBeenCalled();
});

it('requires a reason when quantities change and uses the returned version', async () => {
  coreRepository.projects.setSchoolQuantities.mockResolvedValue({ siteId: 902, version: 3 });
  await render({ siteId: 902, canManageSchools: true });
  const quantity = container.querySelector('input[name="quantity-14"]');
  expect(quantity.getAttribute('min')).toBe('8');
  await act(async () => { setValue(quantity, '12'); });
  expect(container.querySelector('textarea[name="reason"]')).not.toBeNull();
  await act(async () => { container.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  expect(coreRepository.projects.setSchoolQuantities).not.toHaveBeenCalled();
  expect(container.querySelector('[role="alert"]').textContent).toContain('سبب');
  await act(async () => { setValue(container.querySelector('textarea[name="reason"]'), 'تعديل الكمية حسب تحديث الميدان'); });
  await act(async () => { container.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  expect(coreRepository.projects.setSchoolQuantities).toHaveBeenCalledWith(10, 902, {
    expectedVersion: 2, quantities: [{ equipmentTypeId: 14, units: 12 }], reason: 'تعديل الكمية حسب تحديث الميدان',
  }, expect.any(String));
});

it('disables deactivation when the school has execution', async () => {
  await render({ siteId: 902, canManageSchools: true });
  const button = container.querySelector('[data-testid="school-deactivate"]');
  expect(button.disabled).toBe(true);
  expect(container.textContent).toContain('لا يمكن تعطيل');
});

it('shows a reload action on version conflict', async () => {
  coreRepository.projects.updateSchool.mockRejectedValue({ response: { data: { code: 'PROJECT_SCHOOL_VERSION_CONFLICT' } } });
  await render({ siteId: 902, canManageSchools: false });
  await act(async () => { setValue(container.querySelector('input[name="name"]'), 'اسم جديد'); });
  await act(async () => { container.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
  expect(container.querySelector('[role="alert"]').textContent).toContain('عدّل');
  const reload = container.querySelector('[data-testid="school-reload"]');
  await act(async () => { reload.click(); });
  expect(coreRepository.projects.getSchool).toHaveBeenCalledTimes(2);
});
