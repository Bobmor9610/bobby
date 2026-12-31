#!/usr/bin/env bash
# Compile and exercise both candidates against the existing local schema, then roll back.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
endpoint="${DOCKER_HOST:-$(docker context inspect --format '{{.Endpoints.docker.Host}}')}"
[[ "$endpoint" == unix://* ]]
container=supabase_db_rentit
[[ "$(docker inspect --format '{{index .Config.Labels "com.supabase.cli.project"}}' "$container")" == rentit ]]
{
  echo "begin; set local lock_timeout='3s'; set local statement_timeout='15s';"
  cat "$root"/supabase/migrations/20261225100000_customer_order_access.sql
  cat "$root"/supabase/migrations/20261225110000_customer_order_link_management.sql
  cat <<'SQL'
insert into public.users(id,name,email,password_hash,role,status)
values(878601234001,'Fixture','order-access-local-review@example.invalid','unused','customer_service','active');
insert into public.service_orders(id,customer_name,phone,request_number)
values(878601234001,'Fixture','0500000000','LOCAL-ORDER-REVIEW');
set local role service_role;
do $$
declare g jsonb; c uuid:=gen_random_uuid();
begin
  g:=public.manage_customer_order_link(878601234001,'customer_service',878601234001,'read',null,null,null,null,null);
  g:=public.manage_customer_order_link(878601234001,'customer_service',878601234001,'issue',null,g->>'revision','+966500000000','Fixture',repeat('e',64));
  assert public.start_customer_order_challenge(repeat('e',64),c,'fixture')='+966500000000';
  assert public.verify_customer_order_challenge(c,'fixture','test-session');
  assert public.read_customer_order_session('test-session')='LOCAL-ORDER-REVIEW';
  perform public.manage_customer_order_link(878601234001,'customer_service',878601234001,'revoke',(g->>'version')::uuid,g->>'revision',null,null,null);
  assert public.read_customer_order_session('test-session') is null;
  assert not has_function_privilege('anon','public.can_manage_customer_order_link(bigint,text)','execute');
  -- service_role keeps only the row privileges the RPCs use.
  assert not has_table_privilege('service_role','public.customer_order_access','truncate');
  assert not has_table_privilege('service_role','public.customer_access_send_limits','truncate');
  assert not has_table_privilege('service_role','public.customer_order_link_revisions','truncate');
  assert has_table_privilege('service_role','public.customer_order_access','delete');
end $$;
-- A contact change revokes the grant and leaves an audit row; an unchanged write does neither.
reset role;
do $$
declare g jsonb;
begin
  g:=public.manage_customer_order_link(878601234001,'customer_service',878601234001,'read',null,null,null,null,null);
  g:=public.manage_customer_order_link(878601234001,'customer_service',878601234001,'issue',null,g->>'revision','+966500000000','Fixture',repeat('f',64));
  update public.service_orders set phone='0500000000' where id=878601234001;
  assert exists(select 1 from public.customer_order_access where order_id=878601234001), 'unchanged contact must keep the grant';
  update public.service_orders set phone='0511111111' where id=878601234001;
  assert not exists(select 1 from public.customer_order_access where order_id=878601234001), 'contact change must revoke';
  assert (select count(*) from public.audit_logs where target_id='878601234001' and action='revoke_contact_changed'
    and metadata_json->>'grantVersion'=g->>'version')=1, 'automatic revocation must be audited';
end $$;
-- Send budgets whose window ended a day ago are pruned when another recipient starts a challenge.
insert into public.customer_access_send_limits values('+966522222222', now()-interval '2 days', now()-interval '2 days', 3);
do $$
declare g jsonb;
begin
  g:=public.manage_customer_order_link(878601234001,'customer_service',878601234001,'read',null,null,null,null,null);
  g:=public.manage_customer_order_link(878601234001,'customer_service',878601234001,'issue',null,g->>'revision','+966511111111','Fixture',repeat('a',64));
  assert public.start_customer_order_challenge(repeat('a',64),gen_random_uuid(),'fixture2')='+966511111111';
  assert not exists(select 1 from public.customer_access_send_limits where recipient='+966522222222'), 'stale budget must be pruned';
end $$;
rollback;
SQL
} | docker exec -i "$container" psql -Xq -U postgres -d postgres -v ON_ERROR_STOP=1
echo 'Local Supabase schema verification passed and transaction rolled back.'
