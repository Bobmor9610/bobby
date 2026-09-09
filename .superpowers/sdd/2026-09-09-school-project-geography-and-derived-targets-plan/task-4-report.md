# Task 4 report — Eastern school city and education-office import

## Scope delivered

- The import parser now accepts `city_code`, `city_name`, and `education_office`, resolves stable active project-area-city identities, keeps East/West Dammam offices distinct, maps the approved Ahsa label, and blocks `العديد` and Jazan without guessing. City, office, and stable city identity participate in the row fingerprint.
- Preview receives active project cities and existing source fingerprints. The additive migration adds normalized city/office fields and replaces the preview/commit RPC entry points with service-role-only wrappers that revalidate project/area/city ownership before the legacy atomic insert/upsert path, then persist city identity and office in the same transaction.
- Geography reads now return server-owned registry totals and bounded city/office breakdowns from current committed sites and equipment targets. Site listing accepts bounded city and office filters and applies them in Supabase before pagination.
- The Eastern builder now emits exactly one worksheet with city and office columns, leaves unresolved city fields blank, and reports accepted totals separately from blocking source rows. The two supplied source XLSX files were read only and remain unchanged/untracked.

## TDD and verification evidence

- RED: newly added parser and builder contract tests failed before implementation (`undefined` stable city IDs and missing `easternCityForOffice` export); the initial focused run reported 5 failures.
- GREEN: focused Task 4 run passed 79/79 tests across parser, service, geography, migration contract, and builder suites.
- Full Edge API suite passed 1,011/1,011 tests across 104 suites.
- Root affected Node test suites passed 126/126 tests. The Playwright `.spec.js` file was not run through `node --test` because it requires the Playwright runner/configuration.
- Edge lint passed with Node 24. `git diff --check` passed.

## External workbook evidence

Generated only at `/home/bob/rentit-output/eastern-school-registry-2026.xlsx` and inspected with the workbook reader:

- one worksheet: `المنطقة الشرقية`;
- 406 reconciled source rows, 404 importable rows, and exactly two blocking rows;
- blocking codes: one `unknown_city` (`العديد`) and one `city_outside_project_scope` (`الجنوبية / جازان`);
- accepted baseline totals: 687 window units and 2,143 split units;
- accepted additional equipment preserved in review columns: 45 cabinet, 0 concealed, 0 cassette, and 76 package units.

Re-parsing the generated workbook against the eight active Eastern project cities reproduced 404 valid rows, the same two blocking codes, and the accepted 687/2,143 window/split totals.

## Residual risks

- The additive migration has not been applied to any remote environment. Staging migration parity, Supabase advisors, deployment, and five-gate release verification remain required by the repository release process.
- Ownership protection is covered by a strong SQL contract test; a disposable PostgreSQL execution of the new wrapper migration remains a follow-up if migration runtime infrastructure is available.
- The adapter computes exact bounded aggregates from at most the import ceiling of 5,000 current sites. Projects exceeding that bound require a database aggregate RPC before the ceiling is raised.
