import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import repository from '../../repositories/installationAccountingRepository';
import { useLookups } from './shared';

jest.mock('../../repositories/installationAccountingRepository', () => ({ __esModule: true, default: { lookups: jest.fn() } }));
global.IS_REACT_ACT_ENVIRONMENT = true;

let latest;
function Harness() { latest = useLookups(); return null; }
async function mount() {
  const root = createRoot(document.createElement('div'));
  await act(async () => root.render(<Harness />));
  return root;
}

test('names by id, with a #id fallback for unknown ids', async () => {
  repository.lookups.mockResolvedValue({ accounts: [{ id: 1, name: 'شركة أ' }], contractors: [{ id: 2, name: 'مقاول ب' }], bankProfiles: [] });
  await mount();
  expect(repository.lookups).toHaveBeenCalledTimes(1);
  expect(latest.loading).toBe(false);
  expect(latest.accountName(1)).toBe('شركة أ');
  expect(latest.accountName('1')).toBe('شركة أ');
  expect(latest.contractorName(2)).toBe('مقاول ب');
  expect(latest.accountName(99)).toBe('#99');
  expect(latest.contractorName(98)).toBe('#98');
});

test('a failed lookups call sets the error state and keeps the fallbacks', async () => {
  const error = new Error('boom');
  repository.lookups.mockRejectedValue(error);
  await mount();
  expect(latest.loading).toBe(false);
  expect(latest.error).toBe(error);
  expect(latest.accounts).toEqual([]);
  expect(latest.accountName(5)).toBe('#5');
});
