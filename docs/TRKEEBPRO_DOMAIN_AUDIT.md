# Domain migration audit — 2026-10-15

## Approved cutover execution

The owner explicitly approved the Production runner origin change and legacy-domain detachment after the Staging evidence above. Runner origin change has been applied and verified in the effective process environment; all other environment settings compare unchanged. Its protected rollback copy remains on the VPS at `/var/backups/rentit-domain-cutover-20261015-wpzBfa/runner.env` (directory 0700, file 0600).

**Completed:** all three legacy hostname bindings were detached through the Workers Domains API. The remaining five bindings are the new Production frontend (`trkeebpro.app`, `www.trkeebpro.app`), Production API (`api.trkeebpro.app`), and the two new Staging hosts. All three new Production hosts returned API health `200` after detachment. No Worker application version was uploaded and no database was changed. Wrangler route declarations were updated to match, preventing a future deployment of this revision from reattaching the old hosts.

Final DNS inspection also discovered a separate R2 custom-domain binding: `kumeelalnahab.com` → bucket `rentit-files`, enabled in legacy zone `00873301882bafdb200472dc92a6afc4` (observed minimum TLS 1.0). That old-domain binding was removed using Wrangler's R2 domain command, and listing confirmed the bucket has no remaining custom domains. The bucket, its objects, native Worker binding, Supabase storage configuration, and other access settings were not deleted or changed. Restoring this former domain binding, if ever required before reuse by another platform, uses the R2 Custom Domains API with that bucket/domain/zone combination; do not restore it as part of routine rollback once the old domain hosts the new platform.

Legacy Cloudflare domain rollback metadata captured before detachment:

- Account: `507f6fe5b3957bfe68fcc7f91534c3c3`; legacy zone: `00873301882bafdb200472dc92a6afc4`.
- `kumeelalnahab.com`: `tarkeeb-pro-frontend`, environment `production`, former domain ID `d0bc90003aab328e99e2785beab3941f118cc319`.
- `www.kumeelalnahab.com`: `tarkeeb-pro-frontend`, environment `production`, former domain ID `cc3951e8a7b9981dcd31f191fa05a953a27f0753`.
- `api.kumeelalnahab.com`: `tarkeeb-pro-edge-api`, environment `production`, former domain ID `9d47ece7c7f57a6885c48f49af6aa9047d06014c`.

Rollback, if required before another platform claims the old hostnames, reattaches those exact hostname/service/zone combinations through the Workers Domains API. No application upload or database change is needed for domain detachment.

## Evidence and limits

Candidate branch: `agent/domain-completion-audit`, based on deployed `main` revision `a3548c63856fae6a113ff6d72c41120cb74969dc`.

- Static inventory: 97 React route declarations and 223 Worker method/route definitions. Reproduce with `node scripts/audit-domain-surfaces.mjs`.
- All 97 sampled React document paths return the application shell on the new Staging origin. Parameterized paths use synthetic IDs; this does not prove record existence, authorization, or rendered page behavior.
- Runtime source scan: no outbound HTTP URLs on `kumeelalnahab.com`. Email identities remain unchanged.
- Published Production and Staging JavaScript: 10 assets on each hostname, with no old-domain HTTP origin found.
- Live Cloudflare settings: correct Production/Staging Service Bindings, API fallback origins, Excel origin resolution, and CORS. Staging is locked by default.
- At initial audit, old frontend/API hostnames were attached for transition. The approved cutover above subsequently detached them; they no longer route to RentIT.

## Interfaces and source flows

| Surface/source | Canonical path or owner | Verification |
| --- | --- | --- |
| Admin, operations, customer service | React role workspaces → same-origin `/api/*` | Route shells and existing authenticated release suite; new gateway check reads operations, complaints, projects, notifications, source status |
| Operational Excel | `/api/operations/excel-import/preview-upload` and `/upload` → `api-staging.trkeebpro.app` | New valid-workbook multipart check in the enabled release window; requires persisted preview token, one valid row, and server-owned order data |
| Excel processing | `/api/operations/orders/import-jobs` and `/:id/process` | Existing import-job/atomicity tests; the new gateway check intentionally does not commit service orders |
| School/project Excel | `/api/projects/:id/site-imports/*` | Existing school-import and uploader-role E2E |
| Manual order intake and complaints | `/api/operations/orders`, `/api/customer-service/complaints` | Existing customer-service intake E2E checks creation and customer-link isolation |
| Zamil source and VPS runner | `/api/admin/order-sources/*`, `scripts/zamil-import-runner.mjs` | Existing isolated Smart-refresh E2E. Approved Production environment update completed; live process uses the new API, service is active, and new API health from the VPS is `200` |
| Provider/Android ingestion | `/api/provider-sync/orders`, `/api/operations/orders/sync-from-android` | Worker route/security contracts; installed consumer origins and real source delivery are not established by a route inventory |
| Technician mobile/desktop | `/api/mobile/auth/*`, `/api/technician/*`, desktop package configuration | Existing mobile/technician session E2E and migrated desktop source configuration. Installed client versions are not verified |
| Customer portal and project submissions | `/api/customer/*`, project customer routes | Existing customer/project execution E2E and role-boundary checks |
| Legacy booking/cart routes | `/api/bookings`, `/api/cart/checkout` | Included in Worker inventory; no live commerce transactions attempted |
| Private files and project evidence | Storage/R2 bindings behind Worker authorization | Existing resource-recovery and project evidence gates. No storage migration is required by the domain change |
| WhatsApp | `/api/whatsapp/webhook` | **Blocked:** both old and new Production gateway return `503` with `WhatsApp verify token is not configured.` Required WhatsApp provider bindings are absent; no verification or delivery claim |
| Browser Web Push | `notificationsService.js`, `/api/notifications/config` | **Blocked for remote browser delivery:** Production `WEB_PUSH_PRIVATE_KEY` binding absent. Existing subscriptions are origin-specific and employees must subscribe on the new origin after provider configuration |
| Firebase/mobile notifications | Worker Firebase service-account binding | Binding exists; real device delivery not tested |

## Release evidence

Previously successful same-revision gates on `a3548c6`:

- [Authenticated release](https://github.com/Bobmor9610/bobby/actions/runs/38734644244)
- [Load](https://github.com/Bobmor9610/bobby/actions/runs/38736977693)
- [Storage, KV, Queue recovery](https://github.com/Bobmor9610/bobby/actions/runs/38737361463)
- [Resilience](https://github.com/Bobmor9610/bobby/actions/runs/38773413105)
- [Production SLO](https://github.com/Bobmor9610/bobby/actions/runs/38741878970)

New audit candidate release: [38775904048](https://github.com/Bobmor9610/bobby/actions/runs/38775904048), **passed** on code revision `3c1aeafdba78f0a56682db3dcc26cf8342bcb30e`:

- API: 1,244 tests passed; frontend: 537 tests passed; frontend gateway: 13 tests passed.
- Authenticated/browser suite: 37 passed, 1 skipped. The dedicated system-owner navigation test requires separate owner fixture credentials that this workflow does not supply; its UI journey is not claimed as tested. Ordinary admin, operations, customer service, customer, technician, regional manager, project import/execution, and isolated Zamil Smart-refresh journeys passed.
- All declared Staging document paths passed. The added authenticated gateway reads and both operational Excel multipart aliases passed, each creating a server-owned preview with one valid synthetic row.
- Candidate relock succeeded, followed by five consecutive direct/proxied `503` responses and frontend `200` responses. Production was not deployed by this run.

Production rollback versions captured read-only before the proposed cutover:

- Frontend: `bb0133b5-9952-46d5-8ba1-13be32ef0aa0` (100%).
- API: `133d4b3e-baf5-4b2f-98c8-ef6cb2701fa3` (100%).

Recapture these immediately before any approved Production action; they may change after this audit.

## Remaining external closure

Owner clarification on 2026-10-15: WhatsApp Cloud API, browser Web Push, and desktop integration are not currently used. The owner will build a replacement Android application and explicitly directs that the old Android application must not delay domain migration. Those optional/retiring integrations are not migration acceptance blockers. Android delivery remains outside this release rather than verified.

Complete the Production runner cutover before releasing the legacy hostnames:

1. The replacement Android application must use `https://api.trkeebpro.app`. Do not hold the old API hostname open solely for the retiring application; the owner accepts proceeding without that dependency. The local Android source directory recorded in older context is unavailable here.
2. Following exact Production approval, release the old root, `www`, and API routes after the new-origin web/source checks pass. No live WhatsApp callback transition is required for an unused integration.
3. **Completed approved Production change:** on `187.127.225.41`, changed only `TARKEEB_API_ORIGIN` in `/etc/tarkeeb-zamil-runner.env` to `https://api.trkeebpro.app`, then restarted `tarkeeb-zamil-runner.service`. The service is active under `/opt/tarkeeb-pro`, and the effective process environment was verified. Its older deployed source default is overridden explicitly; preserve that override until the runner source is separately updated. The protected backup is recorded above.
4. If enabled in a later task, configure Meta with provider-managed credentials and verify callbacks. For browser Web Push, restore the matching private key or separately approve key replacement and re-subscription. Neither optional feature should be enabled merely to complete this migration.

The final approved Production actions changed the runner origin and detached legacy custom domains only. They did not upload an application version, rotate secrets, change schema, or manually mutate Production business data. The authorized Staging Release Gate applies isolated Staging migrations, recreates test fixtures, opens a temporary test window, and relocks it afterwards.
