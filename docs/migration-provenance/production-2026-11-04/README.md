# Production migration source archive

Recovered 2026-11-04 for read-only release review of `ebpdlfweiojtqwrragzc`. This directory is deliberately outside `supabase/migrations/`. It is **not** a migration execution directory or an authorization to change history. Do not copy all these files into Staging migrations.

`manifest.json` records the original Git commit/path (five files) or Production migration-metadata provenance (two files), exact Production SQL MD5, and local SHA-256. All seven bodies match the live stored SQL bytes. File contents are DDL/function bodies and static configuration; no operational records or credentials were exported. The personal-platform migration includes a static Storage bucket definition, not published content or editor memberships.

The timestamp-compatibility file differs from its Git source in whitespace/comment layout. The complete diff was reviewed; no behavioral change was identified from that diff. The exact Production body is retained instead of claiming byte equivalence with Git.

The unrelated `kumeel_personal_platform` objects exist in this database's migration history. They are archived as historical evidence only; the assignment release must not alter or replicate them.

Recovery preserves final line endings and UTF-8 bytes to permit reproducible digest verification. Do not reformat archived SQL.
