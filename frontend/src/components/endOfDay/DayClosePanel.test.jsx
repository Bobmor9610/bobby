import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { ClosePunctualityCard, DayCloseBadge } from './DayClosePanel';
import ExecutiveSummary from './ExecutiveSummary';

const render = (element) => {
  window.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  const root = createRoot(host);
  act(() => root.render(element));
  return { host, unmount: () => act(() => root.unmount()) };
};

const punctuality = {
  fromDate: '2026-11-23', toDate: '2026-11-29', deadline: '22:00', notClosedDays: 1, pendingDays: 1,
  closers: [{ userId: 5, name: 'Sara', onTime: 2, late: 1, score: 66.7 }, { userId: 6, name: 'Omar', onTime: 1, late: 1, score: 50 }],
};

test.each([
  ['on_time', 'ar', 'أُغلق في الوقت', 'ok'],
  ['late', 'ar', 'أُغلق متأخراً 22:30', 'watch'],
  ['not_closed', 'ar', 'لم يُغلق', 'risk'],
  ['pending', 'ar', 'لم يُغلق بعد', 'neutral'],
  ['late', 'en', 'Closed late 22:30', 'watch'],
])('day-close badge %s (%s) pairs text, icon and tone', (status, lang, text, tone) => {
  const dayClose = { status, closedAtRiyadh: status === 'late' ? { date: '2026-11-29', time: '22:30' } : null, closedBy: ['on_time', 'late'].includes(status) ? { id: 5, name: 'Sara' } : null };
  const { host, unmount } = render(<DayCloseBadge dayClose={dayClose} operationalDate="2026-11-29" lang={lang} />);
  expect(host.textContent).toContain(text);
  expect(host.querySelector(`.r-badge--${tone}`)).not.toBeNull();
  expect(host.querySelector('svg[aria-hidden="true"]')).not.toBeNull();
  unmount();
});

test('a late close on a later date names that date', () => {
  const { host, unmount } = render(<DayCloseBadge dayClose={{ status: 'late', closedAtRiyadh: { date: '2026-11-30', time: '09:15' } }} operationalDate="2026-11-29" lang="en" />);
  expect(host.textContent).toContain('Closed late 2026-11-30 09:15');
  unmount();
});

test('the punctuality card lists closers with their 7-day score and not-closed days apart', () => {
  const { host, unmount } = render(<ClosePunctualityCard punctuality={punctuality} lang="ar" />);
  expect(host.textContent).toContain('انضباط إغلاق اليوم');
  const rows = [...host.querySelectorAll('tbody tr')].map((tr) => [...tr.querySelectorAll('td')].map((td) => td.textContent));
  expect(rows).toEqual([['Sara', '2', '1', '66.7'], ['Omar', '1', '1', '50']]);
  expect(host.textContent).toContain('أيام لم تُغلق (تُحسب متأخرة على الفريق): 1');
  unmount();
});

test('a failed day-close read is shown as unavailable, never as not closed', () => {
  const { host, unmount } = render(<ExecutiveSummary report={{ dayClose: null, closePunctuality: null, dayCloseError: true, managerPerformance: [] }} lang="en" />);
  expect(host.textContent).toContain('Day-close status unavailable');
  expect(host.textContent).toContain('Unable to load day-close punctuality.');
  expect(host.textContent).not.toContain('Not closed');
  unmount();
});

test('the executive layer shows the day-close badge and punctuality card', () => {
  const report = { operationalDate: '2026-11-29', dayClose: { status: 'on_time', closedAtRiyadh: { date: '2026-11-29', time: '21:10' }, closedBy: { id: 5, name: 'Sara' } }, closePunctuality: punctuality, dayCloseError: false, managerPerformance: [] };
  const { host, unmount } = render(<ExecutiveSummary report={report} lang="ar" />);
  expect(host.querySelector('.r-section-header .r-day-close').textContent).toContain('أُغلق في الوقت');
  expect(host.textContent).toContain('بواسطة Sara');
  expect(host.querySelector('.r-punctuality')).not.toBeNull();
  unmount();
});

test('a report without day-close fields (monitoring, older payload) shows neither', () => {
  const { host, unmount } = render(<ExecutiveSummary report={{ managerPerformance: [] }} lang="en" />);
  expect(host.querySelector('.r-day-close')).toBeNull();
  expect(host.querySelector('.r-punctuality')).toBeNull();
  unmount();
});

test('an admin-closed day shows its closer on the badge and is counted apart on the card', () => {
  const report = {
    operationalDate: '2026-11-29', dayCloseError: false, managerPerformance: [],
    dayClose: { status: 'late', closedAtRiyadh: { date: '2026-11-29', time: '22:45' }, closedBy: { id: 1, name: 'Admin', role: 'admin' } },
    closePunctuality: { ...punctuality, otherClosedDays: 3, closers: [{ userId: 5, name: 'Sara', onTime: 1, late: 0, score: 100 }, { userId: 6, name: 'Omar', onTime: 1, late: 1, score: 50 }] },
  };
  const { host, unmount } = render(<ExecutiveSummary report={report} lang="ar" />);
  expect(host.querySelector('.r-day-close').textContent).toContain('أُغلق متأخراً 22:45');
  expect(host.textContent).toContain('بواسطة Admin');
  const names = [...host.querySelectorAll('.r-punctuality tbody tr td:first-child')].map((td) => td.textContent);
  expect(names).toEqual(['Sara', 'Omar']);
  expect(host.textContent).toContain('أيام أغلقها غير مديري العمليات (لا تُحتسب لأحد): 3');
  expect(host.textContent).toContain('يُقاس مديرو العمليات فقط');
  unmount();
});
