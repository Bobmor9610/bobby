import { riyadhDate, riyadhDateTime, riyadhToday } from './riyadhDate';

test('the Riyadh day starts at 21:00 UTC: one minute before stays on the same day, 21:00 moves to the next', () => {
  expect(riyadhDate('2026-12-09T20:59:59Z')).toBe('2026-12-09');
  expect(riyadhDate('2026-12-09T21:00:00Z')).toBe('2026-12-10');
  expect(riyadhDate('2026-12-10T00:00:00Z')).toBe('2026-12-10');
  expect(riyadhDate('2026-12-10T20:59:59.999Z')).toBe('2026-12-10');
});

test('month and year boundaries follow Riyadh, not UTC', () => {
  expect(riyadhDate('2026-12-31T21:00:00Z')).toBe('2027-01-01');
  expect(riyadhDate('2026-02-28T21:30:00Z')).toBe('2026-03-01');
  expect(riyadhDate('2028-02-28T21:00:00Z')).toBe('2028-02-29');
  expect(riyadhDate('2026-12-01T00:00:00+03:00')).toBe('2026-12-01');
  expect(riyadhDate('2026-12-01T02:59:59+03:00')).toBe('2026-12-01');
});

test('a Date and a timestamp give the same day as the text', () => {
  const text = '2026-12-09T21:00:00Z';
  expect(riyadhDate(new Date(text))).toBe('2026-12-10');
  expect(riyadhDate(Date.parse(text))).toBe('2026-12-10');
});

test('a value that is not an instant gives an empty string', () => {
  expect(riyadhDate('')).toBe('');
  expect(riyadhDate('not a date')).toBe('');
  expect(riyadhDate(undefined)).toBe('');
  expect(riyadhDate(NaN)).toBe('');
});

describe('riyadhToday', () => {
  afterEach(() => { jest.useRealTimers(); });
  test.each([
    ['2026-12-09T20:59:59Z', '2026-12-09'],
    ['2026-12-09T21:00:00Z', '2026-12-10'],
    ['2026-12-31T21:00:00Z', '2027-01-01'],
  ])('at %s it is %s', (now, expected) => {
    jest.useFakeTimers().setSystemTime(new Date(now));
    expect(riyadhToday()).toBe(expected);
  });
  test('has the YYYY-MM-DD shape', () => {
    expect(riyadhToday()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });
});

test('riyadhDateTime shows the Riyadh date and 24-hour time, moving the date past 21:00 UTC', () => {
  expect(riyadhDateTime('2026-12-17T22:30:00Z')).toBe('2026-12-18 01:30');
  expect(riyadhDateTime('2026-12-17T10:20:00+00:00')).toBe('2026-12-17 13:20');
  expect(riyadhDateTime('2026-12-17T21:00:00Z')).toBe('2026-12-18 00:00');
  expect(riyadhDateTime('')).toBe('');
  expect(riyadhDateTime(null)).toBe('');
  expect(riyadhDateTime('not a date')).toBe('');
});
