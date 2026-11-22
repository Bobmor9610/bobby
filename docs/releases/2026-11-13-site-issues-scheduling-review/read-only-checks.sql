-- REVIEW PACKAGE ONLY. No DDL/DML and no report/resolution RPC invocation.
-- Verify connector project identity separately; a database name is not a project-ref proof.
-- A: Production BEFORE an explicitly approved rollout. Expected historical snapshot: 145.
begin read only;
select count(*) as history_rows,
       count(*) filter(where name='order_site_issues' or version='20261112160000') as site_issue_history,
       count(*) filter(where name='site_issue_notification_labels' or version='20261113090000') as label_history,
       to_regclass('public.order_site_issues') is not null as site_issue_table_exists
from supabase_migrations.schema_migrations;
with expected(signature,body_md5) as (values
 ('public.create_operational_notification(bigint,text,text,text,bigint,text)','79a99674eeec63a62c0dd01de5fcb1c9'),
 ('public.claim_assignment_push_outbox(bigint,uuid,integer)','296f7637bc466af67853b93b031a005c'),
 ('public.list_pending_assignment_push_outbox(integer)','fb3f0d4efbd3516e0ab85e24e2355717'),
 ('public.apply_manual_order_assignment(bigint,bigint,bigint,jsonb,jsonb,jsonb,jsonb)','e8717cb71a10eb27c4df74cffa68e7a6')
)
select e.signature,p.oid is not null as exists,md5(p.prosrc)=e.body_md5 as body_matches,
       not p.prosecdef as invoker,p.proconfig,
       has_function_privilege('service_role',p.oid,'execute') as service_exec
from expected e left join pg_proc p on p.oid=to_regprocedure(e.signature);
select x.name,has_table_privilege('service_role','public.'||x.name,'SELECT') as service_select,
       has_table_privilege('service_role','public.'||x.name,'INSERT') as service_insert
from unnest(array['users','technicians','user_workspace_roles','service_orders','order_messages','audit_logs','notifications','assignment_push_outbox'])x(name);
rollback;

-- B: Production AFTER approved application of exactly the two reviewed files.
-- Do NOT run B before the functions/table exist. The tool may assign new version IDs;
-- reconcile by name and approved source SHA, record the mapping, NEVER UPDATE old history.
-- Expected history count: 147 only if baseline remained 145 and exactly two records added.
begin read only;
select version,name from supabase_migrations.schema_migrations
where name in('order_site_issues','site_issue_notification_labels') order by version;
select count(*) as history_rows from supabase_migrations.schema_migrations;
with expected(signature,body_md5) as (values
 ('public.report_order_site_issue(bigint,bigint,text,text,uuid,text)','29cc95776337b135cb744b44ed7d31c7'),
 ('public.site_issue_category_label(text)','facd431f85fbe362664e55739402ddaa')
)
select e.signature,md5(p.prosrc)=e.body_md5 as body_matches,not p.prosecdef as invoker,p.proconfig,
 has_function_privilege('anon',p.oid,'execute') as anon_exec,
 has_function_privilege('authenticated',p.oid,'execute') as authenticated_exec,
 has_function_privilege('service_role',p.oid,'execute') as service_exec
from expected e left join pg_proc p on p.oid=to_regprocedure(e.signature);
select relrowsecurity as rls_enabled from pg_class where oid='public.order_site_issues'::regclass;
select has_table_privilege('anon','public.order_site_issues','SELECT') as anon_select,
       has_table_privilege('authenticated','public.order_site_issues','SELECT') as browser_select;
select c,public.site_issue_category_label(c) as label
from unnest(array['customer_unreachable','site_not_ready','access_refused','missing_parts','customer_refused','wrong_address','safety_hazard','other'])c;
rollback;
