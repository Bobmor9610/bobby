import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import coreRepository from '../repositories/coreRepository';
import ProjectGeographyPanel from './ProjectGeographyPanel';

jest.mock('../repositories/coreRepository', () => ({
  __esModule: true,
  default: { projects: {
    getProjectGeography: jest.fn(), getProjectGeographyReferenceData: jest.fn(), saveProjectGeography: jest.fn(),
  } },
}));

global.IS_REACT_ACT_ENVIRONMENT = true;

const geography = {
  project: { id: 7, scopeType: 'regional', countryCode: 'SA', scopeRegionCode: 'eastern', geographyVersion: 4 },
  areas: [{ projectAreaId: 20, name: 'Eastern Region', status: 'active', regionCode: 'eastern', cities: [{ projectAreaCityId: 1, cityCode: 'dammam', status: 'active' }, { projectAreaCityId: 2, cityCode: 'khobar', status: 'active' }] }, { projectAreaId: 21, name: 'West', status: 'canceled', regionCode: 'western', cities: [] }],
  registrySummary: { uniqueSchoolCount: 10, windowSchoolCount: 6, windowDeviceCount: 80, splitSchoolCount: 7, splitDeviceCount: 35 },
  cityBreakdown: [{ cityCode: 'dammam', cityName: 'Dammam', educationOffice: 'East Dammam', uniqueSchoolCount: 5, windowDeviceCount: 40, splitDeviceCount: 10 }, { cityCode: 'dammam', cityName: 'Dammam', educationOffice: 'West Dammam', uniqueSchoolCount: 5, windowDeviceCount: 40, splitDeviceCount: 25 }],
};
const reference = { regions: [{ code: 'eastern', nameAr: 'المنطقة الشرقية', nameEn: 'Eastern Region', sortOrder: 40, cities: [{ code: 'dammam', nameAr: 'الدمام', nameEn: 'Dammam' }, { code: 'khobar', nameAr: 'الخبر', nameEn: 'Khobar' }] }] };

async function renderPanel(props = {}, serverGeography = geography) {
  coreRepository.projects.getProjectGeography.mockResolvedValue(serverGeography);
  coreRepository.projects.getProjectGeographyReferenceData.mockResolvedValue(reference);
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
  await act(async () => { root.render(<ProjectGeographyPanel projectId="7" role="admin" lang="en" {...props} />); await new Promise((resolve) => setTimeout(resolve, 0)); });
  return { container, root };
}

describe('ProjectGeographyPanel', () => {
  beforeEach(() => { jest.clearAllMocks(); window.confirm = jest.fn(() => true); });

  it('renders regional scope, derived KPIs, grouped cities, and keeps canceled areas out of planning', async () => {
    const view = await renderPanel();
    expect(view.container.textContent).toContain('Regional — Eastern Region');
    expect(view.container.textContent).toContain('Unique schools');
    expect(view.container.textContent).toContain('Total devices');
    expect(view.container.textContent).toContain('115');
    expect(view.container.textContent).toContain('East Dammam');
    expect(view.container.textContent).toContain('West Dammam');
    expect(view.container.textContent).not.toContain('Canceled — retained in history');
    expect(view.container.querySelectorAll('.project-geography-area')).toHaveLength(1);
    await act(async () => view.root.unmount());
  });

  it('shows dirty state, confirms save, and sends only city codes with optimistic version', async () => {
    coreRepository.projects.saveProjectGeography.mockResolvedValue({ geographyVersion: 5 });
    const view = await renderPanel();
    const checkbox = view.container.querySelector('input[type="checkbox"]');
    await act(async () => { checkbox.click(); });
    expect(view.container.textContent).toContain('You have unsaved geography changes.');
    await act(async () => view.container.querySelector('button[type="button"]').click());
    expect(window.confirm).toHaveBeenCalled();
    expect(coreRepository.projects.saveProjectGeography).toHaveBeenCalledWith('7', expect.objectContaining({ expectedVersion: 4, areas: expect.arrayContaining([expect.objectContaining({ projectAreaId: 20, cityCodes: expect.any(Array) })]) }), expect.any(String));
    await act(async () => view.root.unmount());
  });

  it('preserves a dirty edit and exposes reload on optimistic conflict', async () => {
    const error = new Error('conflict'); error.response = { status: 409, data: { message: 'changed' } };
    coreRepository.projects.saveProjectGeography.mockRejectedValue(error);
    const fresh = { ...geography, project: { ...geography.project, geographyVersion: 5 }, areas: [{ ...geography.areas[0], name: 'Fresh Eastern', cities: [{ projectAreaCityId: 1, cityCode: 'khobar', status: 'active' }] }] };
    const view = await renderPanel();
    await act(async () => view.container.querySelector('input[type="checkbox"]').click());
    const saveButton = [...view.container.querySelectorAll('button')].find((button) => button.textContent.trim() === 'Save geography');
    await act(async () => saveButton.click());
    expect(view.container.textContent).toContain('Project geography changed on the server.');
    expect(view.container.textContent).toContain('Reload server version');
    coreRepository.projects.getProjectGeography.mockResolvedValue(fresh);
    const reloadButton = [...view.container.querySelectorAll('button')].find((button) => button.textContent.trim() === 'Reload server version');
    await act(async () => reloadButton.click());
    expect(view.container.textContent).toContain('Fresh Eastern');
    expect(view.container.textContent).not.toContain('You have unsaved geography changes.');
    expect(view.container.textContent).toContain('5');
    await act(async () => view.root.unmount());
  });

  it('chooses canonical English city names in the city picker and KPI breakdown', async () => {
    const englishGeography = { ...geography, cityBreakdown: [{ ...geography.cityBreakdown[0], cityNameAr: 'الدمام', cityNameEn: 'Dammam' }] };
    const view = await renderPanel({}, englishGeography);
    expect(view.container.textContent).toContain('Dammam');
    expect(view.container.textContent).not.toContain('الدمام');
    await act(async () => view.root.unmount());
  });
});
