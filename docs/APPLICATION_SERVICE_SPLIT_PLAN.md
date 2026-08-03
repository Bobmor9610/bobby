# Application Service Split Plan

Date: 2026-07-24

`edge-api/src/services/applicationService.js` is still the main service facade for the backend Worker. Do not split it by moving random functions only; the file has shared helpers, shared constants, and route dependencies passed through `createRouteHandlers`.

Split it in this order:

1. `authAdminUsersService.js`
   - Login, logout, registration, admin user management, privileged email handling.

2. `importJobsService.js`
   - Excel preview upload, import job creation, chunk processing, import audit events.

3. `orderSourcesService.js`
   - Zamil order source sync, diagnostics, source state, provider sync routes.

4. `appControlService.js`
   - Desktop app state, device state, app passwords, license checks.

5. `publicCatalogService.js`
   - Public products, bookings, rental inventory, home page public API.

6. `emailHandlingService.js`
   - Inbound email parsing, allow-listing, forwarding, and alert handling.

Before each extraction:

- Add or confirm route-level tests for the affected handlers.
- Move only the constants and helpers needed by the extracted module.
- Keep `applicationService.js` as a temporary facade that re-exports composed handlers.
- Delete migrated code from the facade only after tests pass.

Current immediate cleanup completed:

- Removed the unused `processImportJobBurst` helper.
- Kept `processImportJobInBackground` and route-driven import processing unchanged.
