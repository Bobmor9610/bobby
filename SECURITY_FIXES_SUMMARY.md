# Security fixes summary

Last reviewed: 2026-08-03

## Credential handling

- Environment files and Firebase service-account files are excluded by `.gitignore`.
- Cloudflare, Supabase, Firebase, database, and application credentials must be stored only in the relevant secret manager.
- Documentation contains placeholders only; no live credential value may be committed.
- Any credential disclosed in a terminal, chat, log, or earlier commit must be revoked and replaced.

## Staging isolation

- Staging uses independent Cloudflare Worker, KV, Queue, R2, and Supabase resources.
- Deployment safety checks reject production identifiers in the staging configuration.
- The staging release workflow deploys in the locked state, performs health checks, opens the application only for E2E tests, and closes it in an `always()` cleanup step.

## Verification baseline

- Scan every tracked and newly added file for credential patterns before committing.
- Keep `.env.example` values non-sensitive and clearly marked as placeholders.
- Run package audits per workspace and classify findings by runtime reachability.
- Require tests, lint, configuration validation, migrations, smoke tests, and E2E tests before promotion.

## Incident response

If a credential is exposed:

1. Revoke or rotate it immediately at the issuing provider.
2. Remove it from the working tree and Git history where applicable.
3. Review provider audit logs for misuse.
4. Replace dependent secrets in GitHub, Cloudflare, Supabase, and local environments.
5. Re-run secret scanning before publishing.

See [docs/SECURE_CREDENTIALS.md](docs/SECURE_CREDENTIALS.md) and
[docs/OPERATIONS_RUNBOOK.md](docs/OPERATIONS_RUNBOOK.md) for operational details.
