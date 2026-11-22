import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import toast from 'react-hot-toast';
import { homeService } from '../services/api';
import HomepageEditor from './HomepageEditor';

jest.mock('react-hot-toast', () => ({ success: jest.fn(), error: jest.fn() }));
jest.mock('../context/LangContext', () => ({ useLang: () => ({ lang: 'en' }) }));
jest.mock('react-router-dom', () => ({ Link: ({ children, to }) => <a href={to}>{children}</a> }));
jest.mock('../services/api', () => ({ __esModule: true, homeService: { adminGet: jest.fn(), update: jest.fn() } }));

global.IS_REACT_ACT_ENVIRONMENT = true;

describe('homepage editor concurrency', () => {
  it('sends the loaded revision and keeps the other admin\'s version on a stale conflict', async () => {
    homeService.adminGet.mockResolvedValue({ data: { homeSettings: { contentVersion: 4, heroTitle: 'Mine' }, updatedAt: '2026-11-17T08:00:00.123456+00:00' } });
    homeService.update.mockRejectedValueOnce(Object.assign(new Error('stale'), { response: { status: 409, data: {
      code: 'STALE_CONTENT_SETTINGS', homeSettings: { contentVersion: 4, heroTitle: 'Theirs' }, updatedAt: '2026-11-17T08:05:00.000Z' } } }));
    homeService.update.mockResolvedValueOnce({ data: { homeSettings: { contentVersion: 4, heroTitle: 'Theirs' }, updatedAt: '2026-11-17T08:06:00.000Z' } });
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(<HomepageEditor />); await new Promise((resolve) => setTimeout(resolve, 0)); });
    const form = container.querySelector('form');
    await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(homeService.update.mock.calls[0][0].expectedUpdatedAt).toBe('2026-11-17T08:00:00.123456+00:00');
    expect(toast.error).toHaveBeenCalledWith(expect.stringContaining('Another admin changed the homepage first'));
    expect(Array.from(container.querySelectorAll('input, textarea')).some((field) => field.value === 'Theirs')).toBe(true);
    await act(async () => { form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(homeService.update.mock.calls[1][0].expectedUpdatedAt).toBe('2026-11-17T08:05:00.000Z');
    await act(async () => root.unmount());
    container.remove();
  });

  it('sends an empty precondition when no homepage row was saved yet', async () => {
    homeService.adminGet.mockResolvedValue({ data: { homeSettings: { contentVersion: 4 }, updatedAt: '' } });
    homeService.update.mockReset();
    homeService.update.mockResolvedValueOnce({ data: { homeSettings: { contentVersion: 4 }, updatedAt: '2026-11-17T09:00:00.000Z' } });
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(<HomepageEditor />); await new Promise((resolve) => setTimeout(resolve, 0)); });
    await act(async () => { container.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); await new Promise((resolve) => setTimeout(resolve, 0)); });
    expect(homeService.update.mock.calls[0][0].expectedUpdatedAt).toBe('');
    await act(async () => root.unmount());
    container.remove();
  });
});
