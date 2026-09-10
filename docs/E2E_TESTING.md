# Staging end-to-end testing

The Playwright suite is fail-closed: `playwright.config.js` accepts only
`https://staging.kumeelalnahab.com`. Production and arbitrary origins are
rejected before a browser starts.

## Locked Staging check

Keep `APP_ENABLED=false` and run:

```bash
npm run test:e2e:staging:locked
```

This verifies the frontend security headers, same-origin API health proxy, and
that an ordinary API route remains unavailable with status `503`.

## Enabled authenticated check

Use a dedicated, least-privilege Staging account. Do not reuse Production
credentials and do not store the password in a tracked file.

For local runs, `.env.e2e` is loaded automatically and is ignored by Git. It
may use `E2E_STAGING_EMAIL` / `E2E_STAGING_PASSWORD` (preferred) or the shorter
`E2E_EMAIL` / `E2E_PASSWORD` aliases. Keep the file readable only by its owner.

### Recreate the test identities

The application currently authenticates its operational users from
`public.users`, with workspace roles in `public.user_workspace_roles` and the
technician identity in `public.technicians`. Recreate all six deterministic
E2E identities in one idempotent operation:

```bash
npm run seed:e2e:staging:dry-run
SUPABASE_STAGING_SECRET_KEY='set-in-a-secure-shell-or-secret-store' \
  npm run seed:e2e:staging
```

The seed creates or updates an admin, operations manager, technician manager,
ordinary technician, customer, and scoped Excel uploader. It uses each configured password exactly as
written, rotates its hash on every run, and repairs roles and the technician
profile. By default all six identities share `E2E_STAGING_PASSWORD`;
role-specific password variables can override it. Each role has a deterministic
Staging-only default email, while `E2E_STAGING_EMAIL` remains the admin fallback. The
safety gate accepts only Supabase project `dfxmvsydcjabmlkzmsru`; Production and
look-alike hostnames are rejected before a database client is created.

The manager identity is a top-level `team_role=manager` profile. The ordinary
technician identity remains `team_role=member` and is linked to that manager,
which protects the unchanged field-technician interface while allowing the
manager-only project and team tabs to be tested independently. The seed can
still recreate login identities on an older schema, but the database migration
readiness gate must repair missing team-management columns.

The seed also replaces one exact `E2E-OPS-SEARCH-*` service order with a
deterministic phone number and assigns it to the seeded technician-manager
profile. Cleanup is restricted to that complete request reference and rejects
any non-Staging Supabase origin before its first query.
The operations-manager browser test submits that provisioned phone, requires
successful analytics, list, and search responses, fails on zero matches, and
verifies the matching row is rendered without being opened automatically.
The technician-manager test uses the same scoped fixture and requires its phone
in both the bounded API response and the explicitly submitted search result.

For repeatable local operation, the server-only key may be placed in
`.env.e2e.seed`, which is ignored by Git and must be set to mode `600`. Never put
that key in a `REACT_APP_*` variable, Playwright browser storage, screenshots,
or a committed workflow. In GitHub, store it as
`SUPABASE_STAGING_SECRET_KEY` in the protected `staging` Environment. The
manually dispatched workflow can run the seed immediately before the browser
suite; it never runs on push or against Production.

```bash
export E2E_STAGING_EMAIL='staging-test@example.invalid'
export E2E_STAGING_PASSWORD='set-in-the-shell-or-secret-store'
npm run test:e2e:staging:enabled
unset E2E_STAGING_EMAIL E2E_STAGING_PASSWORD
```

The enabled run requires `APP_ENABLED=true` in the Edge API Staging Worker. The
normal path is the manually dispatched `Staging Release Gate` workflow, which
owns the complete open/test/relock lifecycle. Do not open Staging manually for
routine CI runs.

The authenticated suites cover `/admin`, `/operations-manager`, `/technician`,
and `/customer`. `tests/staging-modern-workspaces.spec.js` additionally proves
explicit-submit search without automatic detail opening, 50-row route-owned
reads, lazy manager project/team endpoints, ordinary-technician isolation,
session restoration after reload, and Arabic RTL/English LTR direction. The
school import, command center, contextual navigation, planning readiness, and
smoke specifications remain in the same enabled-window orchestration.

`tests/staging-project-domain.spec.js` is the unified cross-role acceptance contract. It lists without credentials, but its enabled run is fail-closed and requires the real role identities. The serial journey verifies configuration publication, preview-only uploader scope, technician delivery/installation, manager correction/inspection, operations closure, customer-safe `schoolPercentage` and `equipmentPercentage`, immutable historical baselines after an approved change, and session/role restoration after reload. It captures English LTR at 1366x768 and Arabic RTL at 390x844 under ignored `artifacts/project-domain/`; screenshots contain operational fixture data only and must never contain credential forms or network traces.

The guarded seed also provisions two deterministic, exact-code geography fixtures: `E2E-GEOGRAPHY-NATIONAL-STAGING` and `E2E-GEOGRAPHY-EASTERN-STAGING`. Creation, canonical city ownership, historical canceled areas, and registry commits use the audited project RPC commands; the delivery read projection is bounded to those exact fixture codes and identities. It never selects the first arbitrary project or touches Production data. The protected release workflow sets `E2E_GEOGRAPHY_FIXTURE_ENABLED=true` only in the authenticated E2E step after this seed succeeds; if the enabled E2E window lacks that flag, geography tests fail instead of being silently skipped.

The geography journey proves national canonical-region availability; the eight approved Eastern cities; exact server-derived registry/configuration totals (2 schools, 2 window units, and 4 split units); and that all nine historical Western codes (`JED,TIF,MED,YNB,MAH,ULA,MKK,QNF,LTH`) are absent from active geography and planning filters. It also compares canonical Dammam and education-office values across execution, customer tracking, and the progress report, then proves explicit Jazan/unknown-city preview blockers. The deliberately blocking workbook is never committed. The workflow still relocks in its `always()` path even if provisioning or any assertion fails.

The uploader identity uses `E2E_EXCEL_UPLOADER_EMAIL` and `E2E_EXCEL_UPLOADER_PASSWORD`; the password may fall back to the existing shared `E2E_STAGING_PASSWORD`, while the email remains an explicit Staging-only identity. The guarded seed recreates the exact `E2E-PROJECT-DOMAIN-STAGING` graph, including two immutable baselines, uploader/customer grants, one led installation team, and one technician-assigned school; the acceptance suite selects that code by default instead of the first visible project. `E2E_PROJECT_DOMAIN_CODE` may override it only for another explicitly isolated fixture. Production is prohibited for this specification: the Playwright origin gate accepts only `staging.kumeelalnahab.com`, the Supabase setup key must resolve to `dfxmvsydcjabmlkzmsru`, and the suite never opens, migrates, seeds, or cleans Production.

## Local browser dependencies

Install only Chromium for the current suite:

```bash
npx playwright install chromium
```

If Playwright reports missing Linux libraries, install them once:

```bash
sudo npx playwright install-deps chromium
```

CI installs Chromium and its host dependencies automatically. Reports and
test artifacts are ignored by Git and uploaded by the manually triggered
Staging workflow. Authentication traces are disabled because network traces can
capture credential-bearing request bodies.

## Automated Staging release gate

`.github/workflows/staging-release-gate.yml` is the only workflow that mutates
the Staging kill switch. It is manually dispatched, serialized with
`cancel-in-progress: false`, and performs this sequence in one protected
`staging` environment job:

1. Verify exact Staging identifiers, credentials, tests, and remote Cloudflare
   KV, Queue, R2, Worker secrets, and service bindings.
2. Link only Supabase project `dfxmvsydcjabmlkzmsru`, preview migrations, apply
   them, prove parity, and run database advisors.
3. Recreate the isolated E2E identities, exact operations-search fixture, and the deterministic national/Eastern geography fixtures before any enabled E2E flag is supplied.
4. Capture the currently active API and frontend version IDs, requiring exactly
   one version at 100% traffic for each Worker. Status JSON stays in the runner
   temporary directory and is never appended to release evidence. Before any
   candidate mutation, require five consecutive locked responses so the
   captured API version is a proven safe rollback target.
5. Deploy the Edge API with its committed `APP_ENABLED=false`, then build and
   deploy the Staging frontend with Staging Supabase values. Every Wrangler
   command runs from the exact Worker directory with `--config wrangler.toml`.
6. Require five consecutive locked checks and run locked smoke tests.
7. Open only the Staging Worker, require five consecutive healthy checks, and
   run Playwright with one worker.
8. After successful E2E, deploy the candidate once with its committed
   `APP_ENABLED=false`. If any earlier step or that relock fails, skip any new
   candidate relock and roll both Workers back to the exact captured IDs.
9. Under `always()`, perform no further deployment: prove five consecutive
   direct and proxied `503` responses and upload sanitized evidence. Thus a
   failed path ends on the exact captured API version, while a successful path
   ends on the tested candidate in its locked state.

The protected GitHub `staging` Environment must provide these secrets:

- `CLOUDFLARE_API_TOKEN`
- `SUPABASE_ACCESS_TOKEN`
- `SUPABASE_DB_PASSWORD`
- `SUPABASE_STAGING_SECRET_KEY`
- `E2E_STAGING_EMAIL`
- `E2E_STAGING_PASSWORD`
- `E2E_ADMIN_EMAIL`
- `E2E_ADMIN_PASSWORD`
- `E2E_OPERATIONS_MANAGER_EMAIL`
- `E2E_OPERATIONS_MANAGER_PASSWORD`
- `E2E_TECHNICIAN_MANAGER_EMAIL`
- `E2E_TECHNICIAN_MANAGER_PASSWORD`
- `E2E_TECHNICIAN_EMAIL`
- `E2E_TECHNICIAN_PASSWORD`
- `E2E_CUSTOMER_EMAIL`
- `E2E_CUSTOMER_PASSWORD`

It must also provide the public environment variable
`SUPABASE_STAGING_PUBLISHABLE_KEY`. None of these values belong in repository
files or workflow command arguments.

`E2E_EXCEL_UPLOADER_EMAIL` and `E2E_EXCEL_UPLOADER_PASSWORD` are optional uploader-specific overrides. When omitted, the seed and acceptance specification share the deterministic Staging-only uploader identity and the protected shared `E2E_STAGING_PASSWORD`; neither fallback is valid outside Staging.

The modern-workspace gate deliberately requires explicit role credentials and
fails before deployment when one is absent; it never substitutes an admin
identity for another role. Role-specific values may equal the shared Staging
password operationally, but each variable must be populated in the protected
Environment so the tested role is unambiguous.

`.github/workflows/playwright.yml` runs browser tests only. Its
`expected_app_enabled` input describes the state it expects; it never changes
Cloudflare configuration, runs migrations, or seeds accounts.
