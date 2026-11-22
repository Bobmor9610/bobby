// Internal wake-ups carry no assignment commands. SQL owns authorization,
// leases, policy/capacity revalidation and idempotency for every entry point.
export function createAssignmentAutomationQueueService({ getDatabase, readAssignmentSettings, executeAutomation, now = Date.now }) {
  const flagsReady = env => env.APP_ENABLED !== 'false'
    && ['ASSIGNMENT_POLICY_HTTP_ENABLED', 'ASSIGNMENT_POLICY_WRITES_ENABLED', 'ASSIGNMENT_POLICY_QUEUE_ENABLED'].every(k => env[k] === 'true');
  async function readiness(env, trigger, expectedVersion) {
    if (!flagsReady(env)) return { reason: 'ASSIGNMENT_AUTOMATION_DISABLED' };
    const settings = await readAssignmentSettings(env);
    if (settings.enabled !== true || settings.executionMode !== 'vps_automatic' || (trigger === 'new_orders' && settings.runOnNewOrders !== true)) return { reason: 'AUTOMATION_SETTINGS_DISABLED' };
    const identity = await getDatabase(env)?.assignmentPolicies?.readAutomationIdentity();
    if (identity?.outcome !== 'ready' || identity.enabled !== true || !Number.isSafeInteger(identity.version) || identity.version <= 0
      || !Number.isFinite(Date.parse(identity.expiresAt)) || Date.parse(identity.expiresAt) <= now()
      || (expectedVersion !== undefined && expectedVersion !== identity.version)) return { reason: 'AUTOMATION_IDENTITY_UNAVAILABLE' };
    return { identityVersion: identity.version };
  }
  async function enqueue(env, { trigger = 'new_orders' } = {}) {
    if (!['new_orders', 'interval'].includes(trigger)) throw new TypeError('Invalid assignment wake trigger');
    try {
      const ready = await readiness(env, trigger);
      if (ready.reason) return { outcome: 'skipped', reason: ready.reason };
      if (typeof env.IMPORT_JOBS_QUEUE?.send !== 'function') return { outcome: 'deferred', reason: 'AUTOMATION_QUEUE_UNAVAILABLE' };
      await env.IMPORT_JOBS_QUEUE.send({ type: 'assignmentAutomationWake', trigger, identityVersion: ready.identityVersion });
      return { outcome: 'queued' };
    } catch {
      // Persisted orders remain candidates; the next scheduled sweep repairs a
      // missed wake. Do not fail a successfully persisted import or leak errors.
      return { outcome: 'deferred', reason: 'AUTOMATION_QUEUE_UNAVAILABLE' };
    }
  }
  async function handle(message, env) {
    const b = message?.body;
    if (!b || Object.keys(b).some(k => !['type', 'trigger', 'identityVersion'].includes(k))
      || b.type !== 'assignmentAutomationWake' || !['new_orders', 'interval'].includes(b.trigger)
      || !Number.isSafeInteger(b.identityVersion) || b.identityVersion <= 0) { message.ack(); return; }
    try {
      const ready = await readiness(env, b.trigger, b.identityVersion);
      if (ready.reason) { message.ack(); return; }
      const r = await executeAutomation(env, { trigger: b.trigger, expectedIdentityVersion: b.identityVersion });
      if (r.status !== 200) { message.retry({ delaySeconds: 30 }); return; }
      if (r.body?.hasMoreCandidates || ['RUN_BUSY', 'CADENCE_NOT_DUE'].includes(r.body?.reason)) {
        message.retry({ delaySeconds: r.body?.hasMoreCandidates ? 1 : 60 }); return;
      }
      // Only recognize terminal runner responses. Unknown success envelopes must
      // not silently acknowledge work that may still need reconciliation.
      if (r.body?.outcome === 'committed' || r.body?.skipped === true) message.ack();
      else message.retry({ delaySeconds: 30 });
    } catch { message.retry({ delaySeconds: 30 }); }
  }
  function schedule(ctx, env) {
    if (flagsReady(env)) ctx.waitUntil(enqueue(env, { trigger: 'interval' }));
  }
  return { enqueue, handle, schedule };
}
