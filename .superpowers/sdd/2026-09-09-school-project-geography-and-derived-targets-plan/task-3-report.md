# Task 3 report — national, source-neutral school project creation

## Scope completed

- Replaced the hard-coded western school allocation template with a draft built from active canonical `operational_regions` reference data.
- Added national (`SA`) defaults, national subsets, explicit regional scope, stable uppercase area codes, `regionCode`, and zero `window`/`split` placeholders.
- Added wizard controls for national/regional scope and active-region selection; regional creation is limited to one selected region.
- Extended Worker creation normalization with scope and canonical-region fields, zero-target enforcement, and an atomic RPC payload.
- Added additive `20260909150000_national_project_creation.sql` replacement logic. It validates active canonical region ownership, regional scope, zero placeholders, and writes project/area/target rows in one transaction.
- Kept `20260818120000_create_project_workspace_rpc.sql` unchanged.

## TDD evidence

### Initial RED

Commands:

```text
/home/bob/.nvm/versions/node/v24.18.1/bin/npm --prefix frontend test -- --runInBand src/data/schoolAcProjectTemplate.test.js src/pages/ProjectSetupForm.test.jsx
/home/bob/.nvm/versions/node/v24.18.1/bin/node --test edge-api/test/projectsService.test.js edge-api/test/projectWorkspaceNationalCreationMigration.test.js
```

Result: failed as required. The template still returned legacy quantities and no scope fields; the setup form rendered 6,899 units and 1,426 allocations; the service dropped scope/region fields and accepted nonzero planning quantities; and the replacement migration did not yet exist.

### Focused GREEN

```text
/home/bob/.nvm/versions/node/v24.18.1/bin/npm --prefix frontend test -- --runInBand src/data/schoolAcProjectTemplate.test.js src/pages/ProjectSetupForm.test.jsx
```

Result: exit 0, 4/4 tests passed.

```text
/home/bob/.nvm/versions/node/v24.18.1/bin/node --test edge-api/test/projectsService.test.js edge-api/test/projectWorkspaceCreateMigration.test.js edge-api/test/projectWorkspaceNationalCreationMigration.test.js
```

Result: exit 0, 15/15 tests passed across 3 suites.

## Full verification

- `/home/bob/.nvm/versions/node/v24.18.1/bin/npm --prefix frontend run test:ci -- --runInBand` — exit 0, 447/447 tests passed across 100 suites.
- `/home/bob/.nvm/versions/node/v24.18.1/bin/npm --prefix frontend run lint` — exit 0.
- `env PATH=/home/bob/.nvm/versions/node/v24.18.1/bin:/usr/bin:/bin /home/bob/.nvm/versions/node/v24.18.1/bin/npm --prefix frontend run build` — exit 0; optimized build completed.
- `/home/bob/.nvm/versions/node/v24.18.1/bin/npm --prefix edge-api test` — exit 0, 996/996 tests passed across 102 suites.
- `/home/bob/.nvm/versions/node/v24.18.1/bin/npm --prefix edge-api run lint` — exit 0.
- `git diff --check` — exit 0.
- Disposable PostgreSQL 18 smoke applied the new RPC, created a national project with zero target rows, and rejected an out-of-scope regional area. No remote database was contacted.

The first ordinary `npm` invocation could not run because this shell had no `npm` on `PATH`; verification was rerun with the repository's explicit Node 24 npm executable. The build's nested npm scripts were run with a task-local PATH containing that same executable.

## Self-review and residual risks

- The historical creation migration was not edited; the replacement is additive and keeps the existing function signature and service-role-only grant.
- No remote environment, migration push, seed, reset, deployment, or source workbook was accessed.
- Canonical region existence and active status are enforced in the replacement RPC; service-side validation remains shape/scope validation because the service does not own the catalog.
- The setup form consumes `referenceData` supplied by its caller. Loading that reference data into the project-list page is an integration concern for the planned geography UI task; without it, the form fails closed rather than inventing a geography catalog.

## Commit

Pending self-review commit: `feat(projects): default new school projects to national scope`
