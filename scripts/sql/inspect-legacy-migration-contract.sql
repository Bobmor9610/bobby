-- Metadata only. No operational rows, function bodies, or secrets are returned.
-- Run in a READ ONLY transaction. Compare against a disposable local replay.
WITH target_tables(name) AS (VALUES
  ('whatsapp_messages'),('sync_runs'),('sync_run_items'),('source_raw_orders'),
  ('project_customer_submissions'),('project_customer_submission_files')),
target_functions(name) AS (VALUES
  ('execute_compat'),('assign_project_site_technician'),('submit_project_customer_school'),
  ('read_project_execution_sites_scheduled'),('read_project_customer_sites_scheduled'),
  ('assign_project_sites_to_team')),
target_columns(table_name,column_name) AS (VALUES
  ('service_orders','provider_id'),('service_orders','import_source'),
  ('service_orders','external_order_id'),('service_orders','external_work_order_id'),
  ('service_orders','zamil_status'),('service_orders','return_phase'),
  ('service_orders','return_started_at'),('service_orders','return_deadline'),('service_orders','return_source'),
  ('service_orders','preferred_date'),('service_orders','scheduled_date'),
  ('service_orders','address'),('service_orders','ac_type'),
  ('technicians','coverage_json'),('technicians','excel_technician_code'),
  ('technicians','manager_technician_id'),('technicians','team_role'),
  ('notifications','target_role'),('import_job_chunks','processing_at'),('import_job_chunks','last_error'),
  ('import_jobs','source'),('import_jobs','provider_id'),('import_jobs','import_source'),
  ('complaint_cases','project_id'),('complaint_cases','project_site_id')),
roles AS (SELECT oid,rolname FROM pg_roles WHERE rolname IN ('anon','authenticated','service_role')),
tables AS (
  SELECT c.oid,c.relname,c.relrowsecurity,c.relforcerowsecurity,c.relacl,c.relowner
  FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
  JOIN target_tables t ON t.name=c.relname WHERE n.nspname='public' AND c.relkind='r'
),
table_contracts AS (
  SELECT t.relname AS name,jsonb_build_object(
    'rls',t.relrowsecurity,'forceRls',t.relforcerowsecurity,
    'columns',(SELECT jsonb_agg(jsonb_build_object('name',a.attname,
      'type',format_type(a.atttypid,a.atttypmod),'notNull',a.attnotnull,
      'identity',a.attidentity,'default',pg_get_expr(d.adbin,d.adrelid)) ORDER BY a.attnum)
      FROM pg_attribute a LEFT JOIN pg_attrdef d ON d.adrelid=a.attrelid AND d.adnum=a.attnum
      WHERE a.attrelid=t.oid AND a.attnum>0 AND NOT a.attisdropped),
    'constraints',(SELECT jsonb_agg(pg_get_constraintdef(c.oid,true) ORDER BY pg_get_constraintdef(c.oid,true))
      FROM pg_constraint c WHERE c.conrelid=t.oid),
    'indexes',(SELECT jsonb_agg(pg_get_indexdef(i.indexrelid) ORDER BY pg_get_indexdef(i.indexrelid))
      FROM pg_index i WHERE i.indrelid=t.oid),
    'policies',(SELECT jsonb_agg(jsonb_build_object('name',p.polname,'command',p.polcmd,
      'using',pg_get_expr(p.polqual,p.polrelid),'check',pg_get_expr(p.polwithcheck,p.polrelid)) ORDER BY p.polname)
      FROM pg_policy p WHERE p.polrelid=t.oid),
    'grants',(SELECT jsonb_agg(jsonb_build_object('role',coalesce(r.rolname,'PUBLIC'),
      'privilege',a.privilege_type,'grantable',a.is_grantable) ORDER BY coalesce(r.rolname,'PUBLIC'),a.privilege_type)
      FROM aclexplode(coalesce(t.relacl,acldefault('r',t.relowner))) a
      LEFT JOIN roles r ON r.oid=a.grantee WHERE a.grantee=0 OR r.oid IS NOT NULL)
  ) AS contract FROM tables t
),
function_contracts AS (
  SELECT p.proname||'('||pg_get_function_identity_arguments(p.oid)||')' AS signature,
    jsonb_build_object('bodyMd5',md5(p.prosrc),'language',l.lanname,
      'result',pg_get_function_result(p.oid),'securityDefiner',p.prosecdef,
      'config',p.proconfig,'volatility',p.provolatile,'strict',p.proisstrict,
      'argumentDefaults',pg_get_expr(p.proargdefaults,0),
      'grants',(SELECT jsonb_agg(jsonb_build_object('role',coalesce(r.rolname,'PUBLIC'),
        'privilege',a.privilege_type,'grantable',a.is_grantable) ORDER BY coalesce(r.rolname,'PUBLIC'),a.privilege_type)
        FROM aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
        LEFT JOIN roles r ON r.oid=a.grantee WHERE a.grantee=0 OR r.oid IS NOT NULL)) AS contract
  FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace JOIN pg_language l ON l.oid=p.prolang
  JOIN target_functions f ON f.name=p.proname WHERE n.nspname='public'
)
SELECT jsonb_build_object(
  'tables',(SELECT jsonb_object_agg(name,contract) FROM table_contracts),
  'functions',(SELECT jsonb_object_agg(signature,contract) FROM function_contracts),
  'modifiedColumns',(SELECT jsonb_object_agg(t.table_name||'.'||t.column_name,
    jsonb_build_object('type',format_type(a.atttypid,a.atttypmod),'notNull',a.attnotnull,
      'default',pg_get_expr(d.adbin,d.adrelid)))
    FROM target_columns t JOIN pg_namespace n ON n.nspname='public'
    JOIN pg_class c ON c.relnamespace=n.oid AND c.relname=t.table_name
    JOIN pg_attribute a ON a.attrelid=c.oid AND a.attname=t.column_name AND NOT a.attisdropped
    LEFT JOIN pg_attrdef d ON d.adrelid=c.oid AND d.adnum=a.attnum)
) AS contract;
