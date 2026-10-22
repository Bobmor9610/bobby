import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildOperationsNewOrderNotification } from '../src/services/operationalNotificationPolicy.js';

test('same-day arrival gets a distinct urgency kind and SO reference', () => {
  const result = buildOperationsNewOrderNotification({ soId: 'SO-7', requestNumber: 'WO-99', taskDate: '2026-10-22', preferredDate: '2026-10-23' }, '2026-10-22');
  assert.equal(result.kind, 'new_order_today');
  assert.match(result.body, /SO-7/);
  assert.doesNotMatch(result.body, /WO-99/);
  assert.equal(result.title, 'Urgent: new task due today');
  assert.doesNotMatch(`${result.title} ${result.body}`, /[\u0600-\u06ff]/);
});

test('future, missing and past dates do not raise the same-day arrival alert', () => {
  for (const date of ['2026-10-21', '2026-10-23', '']) {
    const notification = buildOperationsNewOrderNotification({ preferredDate: date }, '2026-10-22');
    assert.equal(notification.kind, 'new_order');
    assert.doesNotMatch(`${notification.title} ${notification.body}`, /[\u0600-\u06ff]/);
  }
});
