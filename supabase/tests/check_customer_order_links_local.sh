#!/usr/bin/env bash
# Disposable PostgreSQL cluster with synthetic records; never connect to a configured project.
set -euo pipefail
root=$(cd "$(dirname "$0")/../.." && pwd)
export PATH="$(pg_config --bindir):$PATH"
dir=$(mktemp -d)
mkdir "$dir/socket"
export PGHOST="$dir/socket" PGPORT=55438 PGDATABASE=postgres PGUSER="$(id -un)"
unset PGSERVICE PGHOSTADDR PGOPTIONS
rest_container=""
cleanup() {
  if [[ -n "$rest_container" ]]; then docker rm -f "$rest_container" >/dev/null || true; fi
  if [[ -f "$dir/db/postmaster.pid" ]]; then pg_ctl -D "$dir/db" -m fast stop >/dev/null; fi
  rm -rf -- "$dir"
}
trap cleanup EXIT
initdb -A trust -D "$dir/db" >/dev/null
pg_ctl -D "$dir/db" -o "-k $PGHOST -c listen_addresses='' -p $PGPORT" -l "$dir/postgres.log" start >/dev/null
db=(psql -X -q -v ON_ERROR_STOP=1)
"${db[@]}" <<'SQL'
create role anon; create role authenticated; create role service_role bypassrls;
create table public.users(id bigint primary key, role text,status text);
create table public.user_workspace_roles(user_id bigint,role text);
create table public.service_orders(id bigint primary key,request_number text,phone text,secondary_phone text,whatsapp_phone text,customer_name text);
insert into users values(1,'customer_service','active'),(2,'technician','active');
insert into service_orders values(1,'FIXTURE','٠٥٠٠٠٠٠٠٠٠',null,null,'Fixture');
SQL
for migration in 20260612000000_audit_logs 20261225100000_customer_order_access 20261225110000_customer_order_link_management 20270101130000_customer_order_link_one_year; do
  "${db[@]}" -f "$root/supabase/migrations/${migration}.sql"
done
"${db[@]}" <<'SQL'
grant select,update on service_orders to service_role;
grant select,insert on audit_logs to service_role;
grant usage on sequence audit_logs_id_seq to service_role;
set role service_role;
do $$
declare g jsonb; initial_revision text; c uuid:=gen_random_uuid();
begin
  g:=manage_customer_order_link(1,'customer_service',1,'read',null,null,null,null,null);
  initial_revision:=g->>'revision';
  assert g->'contacts'=jsonb_build_array('+966500000000');
  begin perform manage_customer_order_link(2,'customer_service',1,'read',null,null,null,null,null);
    raise exception 'unexpected permission'; exception when insufficient_privilege then null; end;
  begin perform manage_customer_order_link(1,'customer_service',1,'issue',null,initial_revision,'+966511111111','Fixture',repeat('a',64));
    raise exception 'unexpected destination'; exception when sqlstate 'PT409' then null; end;
  g:=manage_customer_order_link(1,'customer_service',1,'issue',null,initial_revision,'+966500000000','Fixture',repeat('a',64));
  assert (g->>'validUntil')::timestamptz between now()+interval '364 days' and now()+interval '366 days', 'link lasts one year';
  assert start_customer_order_challenge(repeat('a',64),c,'fixture-proof')='+966500000000';
  assert verify_customer_order_challenge(c,'fixture-proof','fixture-session');
  assert not verify_customer_order_challenge(c,'fixture-proof','fixture-session');
  assert read_customer_order_session('fixture-session')='FIXTURE';
  perform manage_customer_order_link(1,'customer_service',1,'revoke',(g->>'version')::uuid,g->>'revision',null,null,null);
  assert read_customer_order_session('fixture-session') is null;
  assert start_customer_order_challenge(repeat('a',64),gen_random_uuid(),'fixture') is null;
  begin perform manage_customer_order_link(1,'customer_service',1,'issue',null,initial_revision,'+966500000000','Fixture',repeat('a',64));
    raise exception 'accepted stale request'; exception when sqlstate 'PT409' then null; end;
  assert (select count(*) from audit_logs where event_type='customer_order_access')=2;
  assert not has_function_privilege('authenticated','public.manage_customer_order_link(bigint,text,bigint,text,uuid,text,text,text,text)','execute');
end $$;
SQL
# Audit retention must not roll the revision back or allow an old command.
"${db[@]}" <<'SQL'
do $$
declare before_retention jsonb; after_retention jsonb; restored jsonb;
begin
  before_retention:=manage_customer_order_link(1,'customer_service',1,'read',null,null,null,null,null);
  delete from audit_logs;
  after_retention:=manage_customer_order_link(1,'customer_service',1,'read',null,null,null,null,null);
  assert after_retention->>'revision'=before_retention->>'revision';
  update service_orders set phone='0500000001' where id=1;
  update service_orders set phone='0500000000' where id=1;
  restored:=manage_customer_order_link(1,'customer_service',1,'read',null,null,null,null,null);
  assert restored->>'revision'<>before_retention->>'revision';
end $$;
SQL

# Two independent backends, same employee view. Exactly one issuance commits.
revision=$("${db[@]}" -Atc "select manage_customer_order_link(1,'customer_service',1,'read',null,null,null,null,null)->>'revision'")
issue() {
  "${db[@]}" -v rev="$revision" <<'SQL'
set role service_role;
select manage_customer_order_link(1,'customer_service',1,'issue',null,:'rev','+966500000000','Fixture',repeat('a',64)) is not null;
SQL
}
issue >"$dir/first" 2>&1 & first=$!
issue >"$dir/second" 2>&1 & second=$!
success=0
if wait "$first"; then success=$((success+1)); fi
if wait "$second"; then success=$((success+1)); fi
[[ "$success" == 1 ]]
grep -q 'Reload order access' "$dir/first" "$dir/second"

# Verifying the same proof concurrently may create only one usable session.
challenge='efcb26b1-8f73-4a62-a740-f1bf35c33331'
"${db[@]}" -c "update customer_access_send_limits set last_sent=now()-interval '2 minutes'" >/dev/null
"${db[@]}" -c "select start_customer_order_challenge(repeat('a',64),'$challenge','fixture')" >/dev/null
verify() {
  "${db[@]}" -Atc "set role service_role; select verify_customer_order_challenge('$challenge','fixture','$1')"
}
verify first-session >"$dir/a" & first=$!
verify second-session >"$dir/b" & second=$!
wait "$first"
wait "$second"
[[ "$(sort "$dir/a" "$dir/b" | tr -d '\n')" == ft ]]
"${db[@]}" <<'SQL'
delete from service_orders where id=1;
insert into service_orders values(1,'FIXTURE','0500000000',null,null,'Fixture');
do $$
begin
  assert read_customer_order_session('first-session') is null;
  assert read_customer_order_session('second-session') is null;
  assert not exists(select from customer_order_link_revisions where order_id=1);
  assert start_customer_order_challenge(repeat('a',64),gen_random_uuid(),'fixture') is null;
end $$;
SQL
# An OTP belongs to its order, expires, and has a finite retry budget.
"${db[@]}" <<'SQL'
begin;
insert into service_orders values(2,'OTHER','0500000000',null,null,'Other fixture');
insert into users values(3,'technician','active'),(4,'admin','inactive');
insert into user_workspace_roles values(3,'customer_service');
do $$
declare g jsonb; c uuid; other uuid:=gen_random_uuid();
begin
  assert can_manage_customer_order_link(3,'customer_service');
  assert not can_manage_customer_order_link(3,'admin');
  assert not can_manage_customer_order_link(4,'admin');
  g:=manage_customer_order_link(1,'customer_service',1,'read',null,null,null,null,null);
  perform manage_customer_order_link(1,'customer_service',1,'issue',null,g->>'revision','+966500000000','Fixture',repeat('a',64));
  g:=manage_customer_order_link(1,'customer_service',2,'read',null,null,null,null,null);
  perform manage_customer_order_link(1,'customer_service',2,'issue',null,g->>'revision','+966500000000','Other fixture',repeat('b',64));
  delete from customer_access_send_limits;
  for i in 1..5 loop
    c:=gen_random_uuid();
    assert start_customer_order_challenge(repeat('a',64),c,'fixture')='+966500000000';
    assert start_customer_order_challenge(repeat('b',64),other,'second') is null;
    update customer_access_send_limits set last_sent=now()-interval '2 minutes';
  end loop;
  assert start_customer_order_challenge(repeat('b',64),other,'second') is null;
  for i in 1..5 loop assert not verify_customer_order_challenge(c,'wrong','x'); end loop;
  assert not verify_customer_order_challenge(c,'fixture','x');
  update customer_access_send_limits set window_start=now()-interval '2 hours';
  assert start_customer_order_challenge(repeat('b',64),other,'second')='+966500000000';
  update customer_order_access set code_until=now()-interval '1 second' where order_id=2;
  assert not verify_customer_order_challenge(other,'second','x');
  update customer_access_send_limits set last_sent=now()-interval '2 minutes';
  other:=gen_random_uuid();
  assert start_customer_order_challenge(repeat('b',64),other,'second')='+966500000000';
  assert verify_customer_order_challenge(other,'second','only-order-two');
  assert read_customer_order_session('only-order-two')='OTHER';
  update service_orders set phone='0500000001' where id=2;
  assert read_customer_order_session('only-order-two') is null;
  assert start_customer_order_challenge(repeat('b',64),gen_random_uuid(),'new') is null;
end $$;
rollback;
SQL
echo 'Customer order link database checks passed, including concurrent issuance and verification.'

if [[ "${1:-}" == --browser ]]; then
  endpoint="${DOCKER_HOST:-$(docker context inspect --format '{{.Endpoints.docker.Host}}')}"
  [[ "$endpoint" == unix://* ]]
  # Only the disposable Unix socket is shared with PostgREST.
  rest_container=$(docker run -d --pull=never -p 127.0.0.1::3000 \
    --mount "type=bind,src=$PGHOST,dst=/pgsocket" \
    -e "PGRST_DB_URI=postgresql://$PGUSER@/postgres?host=/pgsocket&port=$PGPORT" \
    -e PGRST_DB_SCHEMAS=public -e PGRST_DB_ANON_ROLE=service_role public.ecr.aws/supabase/postgrest:v14.4)
  rest_origin="http://$(docker port "$rest_container" 3000/tcp)"
  curl --silent --show-error --fail --retry 15 --retry-all-errors "$rest_origin/" >/dev/null
  # The concurrency checks used this synthetic destination's hourly allowance.
  "${db[@]}" -c "delete from customer_access_send_limits" >/dev/null
  node "$root/scripts/check-customer-order-link-browser.mjs" "$rest_origin"
fi
