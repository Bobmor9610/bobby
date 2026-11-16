# RentIT Internal Operations

This repository manages the internal operations path for customer service, operations managers, technicians, and related service order workflows.

## Active Direction

Final infrastructure direction:

- `frontend/`: React frontend hosted on Cloudflare.
- `frontend/cloudflare/worker.js`: frontend worker, static asset gateway, and `/api/*` proxy.
- `edge-api/`: Cloudflare Worker API.
- `Supabase Postgres`: final production database target.
- `desktop/`: Electron wrapper for the same frontend.
- `data/data.xlsx`: local Excel reference used for import preview generation.

Current runtime note: the API uses Supabase Postgres. Cloudflare D1 is retained only as legacy rollback/export material and is not an active binding.

## Domains

- Production: `https://trkeebpro.app`, `https://www.trkeebpro.app`, API `https://api.trkeebpro.app`
- Staging: `https://staging.trkeebpro.app`, API `https://api-staging.trkeebpro.app`
- `kumeelalnahab.com` was retired for RentIT on 2026-11-12 and belongs to another account; do not add it to routes, CORS, or origins.

## Operational Flow

1. Customer service creates or imports a service order.
2. Operations managers receive and schedule orders.
3. Technicians receive assigned work in their workspace.
4. Notifications are created for relevant role-based updates.
5. Operational events are audited and background work is processed through isolated queues.

## Local Development

Frontend:

```bash
cd frontend
npm install
npm start
```

API:

```bash
cd edge-api
npm install
npm run dev
```

Desktop build check:

```bash
cd desktop
npm install
npm run build:desktop
```

The local API normally runs at:

```text
http://127.0.0.1:8787/api
```

## Environment

Use `.env.example` as the variable-name checklist only. Put real values in local `.env` files or in Cloudflare/Supabase dashboards.

Never commit:

- real `.env` files
- Cloudflare secrets
- Supabase service role keys
- production credentials
- generated `.wrangler` or `.vercel` state

## Deployment Direction

Active direction:

- Cloudflare frontend.
- Cloudflare Worker API.
- Supabase Postgres after migration.

Deprecated Vercel files are archived under:

```text
docs/archive/deprecated-vercel/
```

They are historical references only.

## Production Safety

- Do not deploy without explicit approval.
- Do not mutate production data without an export/backup first.
- Use the canonical root documents: `AGENTS.md`, `ARCHITECTURE.md`, `API.md`, `DATABASE.md`, and `CONTRIBUTING.md`.
- Prove changes on isolated Staging before requesting a production action.
