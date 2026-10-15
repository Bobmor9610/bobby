# trkeebpro.app Domain Cutover

Last reviewed: 2026-10-15

Completed state: the owner-approved runner origin change and detachment of the old root/`www`/API Worker domains are recorded in `docs/TRKEEBPRO_DOMAIN_AUDIT.md`. Wrangler configuration now declares only the new domain. The transitional procedure below describes the earlier handover phase, not the current live routing.

## Scope

This runbook moves RentIT network access from `kumeelalnahab.com` to `trkeebpro.app` without moving Supabase data, R2 objects, KV data, queues, secrets, or Worker identities.

Canonical hostnames:

- Production frontend: `https://trkeebpro.app`
- Production API: `https://api.trkeebpro.app`
- Staging frontend: `https://staging.trkeebpro.app`
- Staging API: `https://api-staging.trkeebpro.app`

## Repeatable surface verification

`node scripts/audit-domain-surfaces.mjs` inventories React routes and Worker method/route definitions and scans runtime sources, desktop configuration, automation, and workflows for outbound HTTP origins on the old domain. Add `--remote` to GET every declared React document path on the new Staging hostname. Document-shell success does not prove authenticated access or business behavior.

The Staging Release Gate also runs `scripts/staging-excel-gateway-check.mjs` during its guarded enabled window. It signs in with the seeded admin, checks authenticated operations/projects/complaints/notifications/source/WhatsApp status reads, and sends a valid synthetic workbook through both Excel preview aliases. Each response must contain a server-owned preview token and one valid row. It never commits these preview orders or sends provider messages. The run creates two Staging preview records and configured storage copies named `e2e-domain-gateway-*.xlsx`; these are test artifacts, not Production data. `--fixture-check` validates the workbook locally without network access.

Source ingestion, project school imports, manual intake, customer submissions, and technician flows remain covered by their respective authenticated E2E and Worker tests. A configured WhatsApp status or healthy source endpoint does not establish external callback delivery, deployed VPS environment values, installed Android/desktop origins, or Web Push delivery; those require provider/runtime evidence before the old domain is detached.

The old domain is reserved for another platform. It must not remain a RentIT route after final cutover, and it must not be treated as a rollback hostname.

## Stage 1: prepare and validate without Production mutation

1. Run `npm run ops:domain-gate`.
2. Run the required Worker and frontend verification commands from `AGENTS.md`.
3. Confirm `trkeebpro.app` is an active Cloudflare zone and that the four canonical hostnames have no conflicting DNS records.
4. Run `npm run ops:staging-gate:remote` and verify the linked Supabase ref is `dfxmvsydcjabmlkzmsru`.
5. Deploy only the Staging API and frontend Workers after explicit approval for that Staging deployment.
6. Require TLS, direct API health, same-origin API health, authenticated E2E, upload, storage, load, soak, and observability evidence on the new Staging hostnames.

Do not deploy either Production Worker in this stage.

## External dependency inventory

Before Production cutover, update and verify:

- Meta WhatsApp callback: `https://trkeebpro.app/api/whatsapp/webhook`
- Desktop and mobile API origins
- Browser Web Push re-subscription on the new origin
- Zamil import runner and any scheduled scripts
- GitHub environments, monitors, bookmarks, and operational documentation
- Any OAuth or provider allowlists discovered during the preflight

Email addresses ending in `@kumeelalnahab.com` are identities, not HTTP routes. They are unchanged unless a separate mail migration is approved.

## Production cutover gate

Production mutation requires exact owner approval and fresh same-revision Staging evidence. Immediately before deployment:

1. Capture the active API and frontend Worker version IDs for rollback.
2. Confirm the Production Supabase ref remains `ebpdlfweiojtqwrragzc` and that no migration or data mutation is included.
3. Confirm `trkeebpro.app`, `www.trkeebpro.app`, and `api.trkeebpro.app` have no conflicting DNS records.
4. Verify the Meta callback and all non-browser consumers are ready for the new hostnames.
5. Deploy the API Worker, then the frontend Worker, and run the Production smoke suite.

Rollback restores the captured Worker versions on the new domain. It does not reclaim `kumeelalnahab.com` after that domain has been assigned to the other platform.

## Transitional legacy routing

Wrangler deploys custom domains with `override_scope: true`, so any hostname missing from `routes` is detached on deploy. To avoid an outage, Production keeps the legacy hostnames attached during the transition:

- `kumeelalnahab.com` and `www.kumeelalnahab.com` stay on the frontend Worker. Page requests return `308` to `CANONICAL_ORIGIN` (`https://trkeebpro.app`) with path and query preserved; `/api/*` is still proxied so the registered Meta webhook keeps working.
- `api.kumeelalnahab.com` stays on the API Worker for desktop, automation, and webhook clients.

The redirect is driven only by the `CANONICAL_ORIGIN` and `LEGACY_REDIRECT_HOSTS` Production vars; Staging does not set them.

## Old-domain release gate

Owner clarification (2026-10-15): WhatsApp Cloud API, browser Web Push, and desktop integration are not currently used. The owner will build a replacement Android application and explicitly directs that the retiring Android application must not delay migration. Consequently neither that application's update nor its remaining old-host traffic blocks release of the legacy API. The replacement application must use `https://api.trkeebpro.app`. Only required enabled integrations need external delivery evidence. See `docs/TRKEEBPRO_DOMAIN_AUDIT.md` for current verification limits.

Detach the old frontend, API, and Staging custom domains from RentIT only after:

- employee access on `trkeebpro.app` is confirmed;
- operational logs show no required client still calling the old API;
- required enabled webhook integrations pass verification and delivery on the new callback;
- required automation uses the new API; the retiring Android application is an explicitly accepted exception and unused integrations are not blockers;
- the Production SLO monitor is healthy on the new hostnames.

Users will sign in again on the new domain because the browser authentication cookies are host-only.

To release the old domain, remove the three legacy `routes` entries and `LEGACY_REDIRECT_HOSTS`, then redeploy the API Worker and the frontend Worker.
