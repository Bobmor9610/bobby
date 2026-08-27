# Database Access Layer

This folder is the database boundary for the Supabase/Postgres runtime.

Current runtime:

```text
DB_PROVIDER=supabase
```

Supabase is the default adapter. D1 is retained only as an explicit legacy
fallback for rollback or old export tooling:

```text
DB_PROVIDER=d1
```

For production, use:

```text
DB_PROVIDER=supabase
SUPABASE_API_MODE=production
SUPABASE_URL=<project url>
SUPABASE_SCHEMA=public
```

`SUPABASE_SECRET_KEY` or `SUPABASE_SERVICE_ROLE_KEY` must be configured as a
backend/Worker secret. Do not expose it to React or mobile clients.

## Adapter Shape

Use grouped methods instead of calling `env.DB.prepare(...)` directly from route handlers:

- `settings.*`
- `operations.*`
- `notifications.*`
- Later: `orders.*`
- Later: `technicians.*`
- Later: `auth.*`

## Migration Order

1. Keep new runtime work on the Supabase adapter path.
2. Use D1 only when `DB_PROVIDER=d1` is deliberately set for rollback.
3. Keep legacy D1 scripts out of normal deployment workflows.

`ordersService` uses the adapter's `serviceOrders` domain operations for row reads,
bounded reference matching, updates, inserts, technician lookup, and photo metadata.
Do not reintroduce `env.DB` or `execute_compat` into that service; add a named
operation to both adapters when its persistence contract grows.

## Rules

- Supabase is the normal default. Do not add new D1-only runtime behavior.
- Keep SQL inside adapters where practical.
- Route handlers should gradually depend on adapter methods rather than raw database bindings.
