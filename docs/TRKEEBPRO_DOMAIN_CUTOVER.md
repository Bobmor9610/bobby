# trkeebpro.app Domain Cutover

Last reviewed: 2026-10-15

## Scope

This runbook moves RentIT network access from `kumeelalnahab.com` to `trkeebpro.app` without moving Supabase data, R2 objects, KV data, queues, secrets, or Worker identities.

Canonical hostnames:

- Production frontend: `https://trkeebpro.app`
- Production API: `https://api.trkeebpro.app`
- Staging frontend: `https://staging.trkeebpro.app`
- Staging API: `https://api-staging.trkeebpro.app`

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

Detach the old frontend, API, and Staging custom domains from RentIT only after:

- employee access on `trkeebpro.app` is confirmed;
- operational logs show no required client still calling the old API;
- WhatsApp webhook verification and message delivery pass on the new callback;
- desktop/mobile clients and automation use the new API;
- the Production SLO monitor is healthy on the new hostnames.

Users will sign in again on the new domain because the browser authentication cookies are host-only.

To release the old domain, remove the three legacy `routes` entries and `LEGACY_REDIRECT_HOSTS`, then redeploy the API Worker and the frontend Worker.
