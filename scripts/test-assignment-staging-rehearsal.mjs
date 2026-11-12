#!/usr/bin/env node
// Offline preflight only. Deliberately has no database, HTTP or credential access.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

export const STAGING_REF = 'vujcasxqmzltfmstijwu';
export function buildManifest({ target = STAGING_REF, execute = false, root = fileURLToPath(new URL('../', import.meta.url)) } = {}) {
  if (target !== STAGING_REF) throw new Error('TARGET_DENIED: only the approved Staging ref is accepted');
  if (execute) throw new Error('EXECUTION_BLOCKED: owner approval alone cannot resolve global candidate isolation; this artifact implements offline preflight only');
  const migration = 'supabase/migrations/20261031160453_assignment_automation_runs.sql';
  const sql = readFileSync(resolve(root, migration), 'utf8');
  const rpcs = ['claim_assignment_automation_run', 'prepare_assignment_automation_run_page', 'commit_assignment_automation_run_page', 'release_assignment_automation_run'];
  for (const rpc of rpcs) if (!sql.includes(`function public.${rpc}(`)) throw new Error(`SOURCE_DRIFT: missing ${rpc}`);
  if (!sql.includes("list_assignment_policy_candidates(r.date_from,r.date_to,r.after_order_id,'')") || !sql.includes('assignment_automation_run_state where id=1')) {
    throw new Error('SOURCE_DRIFT: reassess candidate scope and singleton isolation before preparing a new manifest');
  }
  return {
    schemaVersion: 1, mode: 'offline-preflight', target, remoteContacted: false, writesPerformed: false,
    preflight: 'passed', rehearsal: 'blocked', activationAuthorized: false,
    source: migration, rpcs,
    fixtures: { managers: 3, cityAreaPolicies: 4, timezone: 'Asia/Riyadh', days: ['execution-day', 'execution-day+1'], orders: [500, 1001], deviceCounts: [1, 2, 5], ownerTag: 'unique-rehearsal-UUID', realAccounts: false },
    scenarios: [
      { name: 'pagination-500', pages: [500], acceptance: '500 distinct candidate decisions; final partial=false' },
      { name: 'pagination-1001', pages: [500, 500, 1], acceptance: 'stable run/identity/policy version; monotonic cursor; 1001 distinct decisions' },
      { name: 'ten-claims', contenders: 10, acceptance: 'exactly one active lease; losers explicitly classified; no lost owned candidates' },
      { name: 'ten-writers-last-capacity', contenders: 10, writers: ['policy commit', 'manual assignment', 'persisted import'], acceptance: 'one last-slot assignment; zero area/global order/device overcap; no duplicate audit/outbox effects' },
      { name: 'retry-and-expiry', acceptance: 'same commit replay has identical result; expired lease cannot commit; resumed page advances once' },
      { name: 'fail-closed', acceptance: 'anon/authenticated RPC denied; unauthorized actor denied; missing/expired delegation, stopped settings, guard=false and policy drift reject writes' },
    ],
    evidence: { required: ['per-operation elapsed milliseconds', 'p50/p95/p99 by operation with sample counts', 'conflict/error reasons', 'assigned/reviewed/rejected/conflicted totals', 'candidate ID set reconciliation', 'service_orders capacity vs limits', 'audit/outbox effect identities', 'before/after settings and fixture ownership'], elapsedP50Ms: null, elapsedP95Ms: null, elapsedP99Ms: null },
    blockers: [
      'Automation validates the global candidate page with an empty city filter and uses singleton run state. Fixture-only IDs or unique city codes cannot fence the real scheduler.',
      'Claim scope is today/tomorrow in Asia/Riyadh; a remote historical test window cannot isolate these claims.',
      'Ten concurrent connections require committed shared fixtures/settings; one rollback transaction cannot provide their visibility.',
      'Delegation history is immutable and referenced by runs. Deleting users/identity events or restoring old version counters is not an acceptable cleanup.',
      'APP_ENABLED=false suppresses Worker entry but does not establish that database triggers or other consumers have no side effects. Trigger/consumer inventory is required before durable inserts.',
    ],
    requiredAuthorization: [
      'A separate disposable synthetic-only Staging test target and its exact ref, OR an explicitly approved exclusive rehearsal window with a separately reviewed fixture-only isolation mechanism; existing candidates must never be modified.',
      'Exact synthetic users/technicians/orders/policies creation scope, bounded guard/settings/delegation changes, and retained immutable test history.',
      'Exact restoration via current-version administrative RPCs and owned dependency cleanup; no reset, truncation, broad deletes or counter rollback.',
    ],
    nextImplementation: 'After isolation is resolved, implement the executable adapter and cleanup ledger, inspect triggers/consumers, and review it before any remote mutation. This flag cannot execute the manifest.',
  };
}

export function main(args = process.argv.slice(2)) {
  let target = STAGING_REF;
  let execute = false;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--target') target = args[++i] ?? '';
    else if (args[i] === '--confirm-staging-assignment-rehearsal') execute = true;
    else if (args[i] !== '--dry-run') throw new Error('Unknown argument; supported: --dry-run --target REF --confirm-staging-assignment-rehearsal');
  }
  return buildManifest({ target, execute });
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.stdout.write(`${JSON.stringify(main(), null, 2)}\n`); }
  catch (error) { process.stderr.write(`${error.message}\n`); process.exitCode = 1; }
}
