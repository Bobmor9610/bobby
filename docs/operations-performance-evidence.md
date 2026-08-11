# Operations Performance Evidence

Last updated: 2026-08-09

## Current status

The local budget evaluator and local application verification are implemented. Operations performance is **not yet verified**: no baseline/candidate runtime measurements, database query plans, or Supabase advisor results have been collected in the isolated Staging environment for this change.

Passing local tests proves that the evaluator applies the approved arithmetic consistently. It does not prove that the deployed system meets those budgets.

## Measurement contract

The baseline and candidate files are JSON objects with these finite numeric fields:

- `dashboardRequests`, `taskRequests`, and `maxTaskRows`
- `dashboardBytes`, `weeklyBytes`, and `taskDomNodes`
- `workerAnalyticsP95Ms`, `workerListP95Ms`, `workerAnalyticsP99Ms`, and `workerListP99Ms`
- `dbAnalyticsP95Ms` and `dbListP95Ms`

Baseline fields must be greater than zero; candidate fields must be non-negative. Both files must come from the same bounded profile, dataset shape, cache state, browser/runtime version, and sampling method. Record sample counts and raw sanitized evidence beside the JSON inputs; the evaluator does not establish comparability by itself.

Run:

```bash
npm run ops:performance:check -- --baseline <baseline.json> --candidate <candidate.json>
```

The command writes a machine-readable JSON report. It exits `0` when every budget passes, `1` when measurements are valid but a budget fails, and `2` when arguments, files, JSON, or metrics are invalid.

## Approved budgets

| Measure | Candidate budget |
|---|---:|
| Initial dashboard operations requests | at most 2 |
| Initial task-list operations requests | at most 3 |
| Raw rows in any initial task-list response | at most 40 |
| Initial dashboard operations JSON bytes | at least 60% below baseline |
| Initial weekly-task operations JSON bytes | at least 70% below baseline |
| Task-list DOM nodes | at least 40% below baseline |
| Analytics and list Worker p95 | each at most 500 ms |
| Analytics and list Worker p99 | each at most 1,000 ms |
| Aggregate and list database p95 | each at most 250 ms |
| Analytics/list Worker and database p95 regression | no endpoint more than 10% above its own baseline |

Absolute latency ceilings and the relative no-regression rule must both pass.

## Remote evidence still required

Task 9 Step 5 remains deliberately unexecuted. In a separately approved, controlled Staging window, first verify the linked Supabase ref is exactly `dfxmvsydcjabmlkzmsru`; stop if any command resolves to Production ref `ebpdlfweiojtqwrragzc`. Then collect comparable baseline/candidate measurements, representative `EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON)` evidence, migration parity, and Supabase security/performance advisors. Keep `APP_ENABLED=false` outside the approved measurement window.

Do not describe this work as performance-verified until the resulting report passes every budget and the required remote database/runtime evidence is retained.
