-- Additive change: each evidence file now carries a customer-facing content
-- category (serial number / installation / old unit) chosen by the
-- staff/technician at upload time, distinct from evidence_kind (which
-- remains workflow-derived, e.g. stage_proof). Existing rows default to
-- 'installation', the most common case for evidence uploaded to date.

alter table public.project_execution_evidence
  add column evidence_category text not null default 'installation'
    check (evidence_category in ('serial_number', 'installation', 'old_unit'));
