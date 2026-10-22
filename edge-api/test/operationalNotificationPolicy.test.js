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

test('assignment delivery displays the external SO ID and keeps the internal ID only as routing metadata', async () => {
  const { formatAssignmentPushPayload, getNotificationSoId } = await import('../src/services/operationalNotificationPolicy.js');
  const result = formatAssignmentPushPayload({ title: 'طلب جديد', body: 'الطلب 42', kind: 'assignment', relatedOrderId: 42 }, { external_order_id: '987654321', request_number: 'INTERNAL-REQUEST' });
  assert.match(result.body, /SO ID 987654321/);
  assert.doesNotMatch(result.body, /INTERNAL-REQUEST|42|[ء-ي]/);
  assert.equal(result.relatedOrderId, 42);
  assert.equal(getNotificationSoId({ id: 42, woId: 'WO-9' }), 'unavailable');
});
