# Migration version aliases between the repository and Production

Two migrations carry different version numbers in the repository (aligned to Staging by
commit `6a8bfd1`) and in Production's `supabase_migrations.schema_migrations`:

| Name | Repository / Staging | Production |
|---|---|---|
| `allow_team_lead_evidence_and_issues_extra_work_category` | `20260919225313` | `20260919230554` |
| `restore_project_site_contacts_with_assignee_filter` | `20260919231838` | `20260919232943` |

Consequence: a timestamp-based tool (`supabase db push`, `migration up`) run against
Production would treat the repository versions as unapplied and re-run their DDL.

Rule until the owner approves a history repair: never run timestamp-based migration
commands against Production or Staging. Apply only named, reviewed files, one at a time,
with approval, and record each application. Reconcile against the owner's SQL Editor export
of `schema_migrations` for each environment before any change.

Source: `history-versions.json` (Production capture 2026-11-04, metadata only) and
`docs/handoffs/2026-11-12-repository-recovery-and-reconciliation.md` section 4.2.
