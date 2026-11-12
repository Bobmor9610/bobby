// Blocks Production deploys from the repository config until it is reconciled with
// what is live. On 2026-11-12 the Production sections of edge-api/wrangler.toml and
// frontend/wrangler.toml differed from the live Workers: assignment flags (live true,
// config false), WEB_PUSH_PUBLIC_KEY, API_FALLBACK_ORIGIN/CANONICAL_ORIGIN, and routes
// that claim kumeelalnahab.com, which now belongs to another Cloudflare account.
// See docs/handoffs/2026-11-12-repository-recovery-and-reconciliation.md.
// Remove this guard only with owner approval, after the config matches Production.
import process from "node:process";

const target = process.argv[2] || "production";
console.error(
  `Production deploy blocked for ${target}: the repository's Production wrangler config ` +
    "does not match the live Worker (flags, push key, origins, domains). Reconcile it first; " +
    "see docs/handoffs/2026-11-12-repository-recovery-and-reconciliation.md."
);
process.exit(1);
