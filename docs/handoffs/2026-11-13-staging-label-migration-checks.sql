-- Prepared 2026-11-13, NOT executed. Read-only checks for the next Staging phase.
-- Run each block in a read-only transaction. Never point section C at Production.

-- A. footer_settings (Staging vujcasxqmzltfmstijwu and Production ebpdlfweiojtqwrragzc).
-- Returns counts and the matching retired-domain tokens only, not the whole footer.
begin read only;
select count(*) as rows,
       count(*) filter (where to_jsonb(f)::text ilike '%kumeelalnahab%') as rows_with_retired_domain,
       (select array_agg(distinct m[1])
          from public.footer_settings f2,
               regexp_matches(to_jsonb(f2)::text, '([A-Za-z0-9._%+-]*@?[A-Za-z0-9.-]*kumeelalnahab\.[a-z]+)', 'g') m)
         as retired_tokens
from public.footer_settings f;
rollback;

-- B. Staging preflight, before any approved application of 20261113090000.
begin read only;
select count(*) as history_rows,
       bool_or(version = '20261112160000') as site_issues_applied,
       bool_or(version = '20261113090000') as labels_already_applied
from supabase_migrations.schema_migrations;
select md5(pg_get_functiondef('public.report_order_site_issue(bigint,bigint,text,text,uuid,text)'::regprocedure)) as report_fn_md5,
       to_regprocedure('public.site_issue_category_label(text)') is not null as label_fn_exists;
rollback;

-- C. Staging postflight, after the approved application.
begin read only;
select p.proname, p.prosecdef as security_definer, p.provolatile, p.proconfig,
       has_function_privilege('authenticated', p.oid, 'execute') as authenticated_exec,
       has_function_privilege('anon', p.oid, 'execute') as anon_exec,
       has_function_privilege('service_role', p.oid, 'execute') as service_exec
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public' and p.proname in ('site_issue_category_label', 'report_order_site_issue');
select pg_get_functiondef('public.report_order_site_issue(bigint,bigint,text,text,uuid,text)'::regprocedure)
         like '%site_issue_category_label(p_category)%' as report_uses_label;
select c, public.site_issue_category_label(c) as label
from unnest(array['customer_unreachable','site_not_ready','access_refused','missing_parts',
                  'customer_refused','wrong_address','safety_hazard','other']) c;
-- Existing site_issue notifications keep their old text. Show counts only, never bodies.
select count(*) filter (where body ~ ': [a-z_]+( — |$)') as raw_code_rows,
       count(*) as site_issue_rows,
       count(*) - count(distinct (user_id, related_order_id, body)) as duplicate_rows
from public.notifications where kind = 'site_issue';
rollback;
-- The end-to-end text and non-duplication check needs a new synthetic report
-- (fixture order + technician + idempotent retry) and is a Staging data write.
-- It needs its own approval and cleanup plan.
