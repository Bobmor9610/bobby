import assert from 'node:assert/strict';
import test from 'node:test';
import { encodeEngagementCursor, readEngagementListQuery } from '../src/services/customerEngagementReadPolicy.js';

for (const kind of ['follow-up', 'timeline']) {
  test(`${kind} keyset cursors retain PostgreSQL microsecond precision and offset`, () => {
    const timestamp = '2026-11-16T12:00:00.123456+03:00';
    const cursor = encodeEngagementCursor(kind, { id: 42, dueAt: timestamp, occurredAt: timestamp });
    const query = readEngagementListQuery(new URL('https://example.invalid/?cursor='+cursor), { timeline: kind === 'timeline' });
    assert.deepEqual(query.cursor, { timestamp, id: 42 });
  });
}
