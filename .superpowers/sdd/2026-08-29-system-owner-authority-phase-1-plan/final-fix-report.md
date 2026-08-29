# Phase 1 final pre-Staging fix report

Date: 2026-08-29

## Scope completed

- Technician update and delete now pass the linked, server-derived numeric application user id through a focused managed-authority guard before any database or Supabase Auth mutation. The guard deliberately does not fall back to the technician record id.
- A non-owner `admin` or `operations_manager` targeting an active owner technician receives `403 system_owner_protected`; authority-store errors fail closed with `503 system_authority_unavailable`. Owner self-delete remains `409 last_owner_protected`. Non-owner technician update/delete paths remain available.
- The guard tests prove zero profile rename, email update, password-reset, technician deactivation, Auth deletion, and managed-user deletion side effects on denials. A source-order test ties the guard to the specialized lifecycle functions before their write calls.
- Stored grant/revocation reasons accept surrounding whitespace only after trimming and applying the 10--500 character bounds. Command-input reasons remain strict JSON strings and are returned trimmed.
- `build:staging` preserves the public Staging Supabase URL and explicitly clears `REACT_APP_LICENSE_API_ORIGIN`, preventing an ambient license origin from being embedded. The generic/Production build command remains unchanged.
- Added explicit ordinary numeric-admin session evidence for an empty `systemAuthorities` hint and expanded the production email-authorization scan to both `applicationService` and `authRequest`.
- No migration was added or changed; actor foreign-key indexes remain deferred.

## TDD recovery evidence

The working tree contained uncommitted production and test edits on arrival. I preserved only the scoped edits after reviewing the diff, then temporarily removed only the corresponding production hunk for each new behavior while leaving its test in place:

1. Replaced the authority-handler call inside `managedTechnicianAuthorityGuard` with its authorized callback. `node --test edge-api/test/managedTechnicianAuthorityGuard.test.js` then reported 7 failures of 10 tests: owner-target update/delete denials became `200` instead of `403`, authority lookup failure became `200` instead of `503`, and owner self-delete became `200` instead of `409`. The real handler call was restored.
2. Replaced trimmed stored-reason validation in `scripts/system-owner-authority.mjs` with the prior whitespace-rejecting check. `node --test --test-name-pattern='accepts stored grant' tests/system-owner-authority-script.test.js` failed with `System authority grant inspection returned a malformed row.` The trimmed validation was restored.
3. Removed only `REACT_APP_LICENSE_API_ORIGIN=` from `frontend/package.json` `build:staging`. `node --test --test-name-pattern='clears an ambient license origin' frontend/cloudflare/staging-build-scripts.test.mjs` failed because the command no longer matched the safe Staging build. The explicit empty override was restored.

All recovery commands used `/home/bob/node-v24.18.1-linux-x64/bin/node` (v24.18.1). No environment, credential, remote, migration, or deployment command was run.

## Verification

- Focused Node tests: 67 passed, 0 failed.
- Full Worker suite: 693 passed, 0 failed.
- Worker lint: 0 errors; 4 pre-existing warnings in `dailyOperationsReportService.js` for unused callback arguments.
- System-owner authority command suite: 21 passed, 0 failed.
- Frontend Worker tests: 9 passed, 0 failed.
- Frontend lint: passed.
- Frontend Production build: passed.
- Frontend Staging build/verification: build completed with the explicit empty license origin; `validate-staging-build.mjs` passed (`22` files scanned, no Production findings, Staging marker present).

## Residual concerns

- This is local code and artifact evidence only. Staging migration/advisor/smoke/load checks and any deployment remain intentionally out of scope and require their separate guarded authorization.
