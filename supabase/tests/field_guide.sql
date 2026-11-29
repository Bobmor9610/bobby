-- Behavioural checks for 20261113120000_field_guide.sql. Run only through
-- run_field_guide_checks.sh, which wraps everything in one rolled-back transaction.
-- Synthetic accounts only; nothing persists.
-- synthetic accounts (rolled back)
insert into public.users (id, name, email, password_hash, role, status) overriding system value values
  (990001,'Synthetic Admin','fg-admin@example.test','x','admin','active'),
  (990002,'Synthetic Tech','fg-tech@example.test','x','technician','active'),
  (990003,'Synthetic Tech 2','fg-tech2@example.test','x','technician','active'),
  (990004,'Inactive Tech','fg-tech3@example.test','x','technician','disabled');
insert into public.technicians (user_id, name, phone, zone) values (990002,'Synthetic Tech','0','x');
-- Local stack is behind Staging; mirror the grants Staging already has (rolled back).
grant select on public.user_workspace_roles, public.users, public.technicians to service_role;
grant insert on public.audit_logs to service_role;
set local role service_role;
do $$
declare r jsonb; ok boolean;
  s jsonb := '[{"id":"deductions","category":"deductions","title":{"ar":"الخصومات"},"body":{"ar":"التأخير بدون سبب"}}]';
begin
  r := public.read_current_field_guide(990002);
  assert r->'guide' = 'null'::jsonb, 'empty guide';
  r := public.publish_field_guide(990001,'admin',0,'دليل الفني',s,true,'first','req-1');
  assert (r->>'version')::int = 1, 'v1';
  begin perform public.publish_field_guide(990001,'admin',0,'x',s,true,'',''); assert false;
  exception when others then assert sqlerrm = 'FIELD_GUIDE_VERSION_CONFLICT', sqlerrm; end;
  begin perform public.publish_field_guide(990001,'admin',1,'x','[{"id":"Bad id","category":"deductions","title":{"ar":"a"},"body":{"ar":"b"}}]',true,'',''); assert false;
  exception when others then assert sqlerrm = 'FIELD_GUIDE_CONTENT_INVALID', sqlerrm; end;
  begin perform public.publish_field_guide(990001,'admin',1,'x','[{"id":"a","category":"deductions","title":{"ar":"a"},"body":{"ar":"b"}},{"id":"a","category":"general","title":{"ar":"a"},"body":{"ar":"b"}}]',true,'',''); assert false;
  exception when others then assert sqlerrm = 'FIELD_GUIDE_CONTENT_INVALID', 'dup ids: '||sqlerrm; end;
  begin perform public.publish_field_guide(990002,'admin',1,'x',s,true,'',''); assert false;
  exception when others then assert sqlerrm = 'FIELD_GUIDE_ACTOR_INVALID', sqlerrm; end;
  begin perform public.read_current_field_guide(990004); assert false;
  exception when others then assert sqlerrm = 'FIELD_GUIDE_ACTOR_INVALID', sqlerrm; end;
  r := public.acknowledge_field_guide(990002, 1, 'req-2');
  assert (r->>'created')::boolean, 'ack created';
  r := public.acknowledge_field_guide(990002, 1, 'req-3');
  assert not (r->>'created')::boolean, 'ack replay';
  r := public.read_current_field_guide(990002);
  assert r->>'acknowledgedAt' is not null, 'ack visible';
  perform public.publish_field_guide(990001,'admin',1,'دليل الفني',s,true,'second','');
  begin perform public.acknowledge_field_guide(990002, 1, ''); assert false;
  exception when others then assert sqlerrm = 'FIELD_GUIDE_VERSION_STALE', sqlerrm; end;
  begin perform public.acknowledge_field_guide(990002, 9, ''); assert false;
  exception when others then assert sqlerrm = 'FIELD_GUIDE_NOT_FOUND', sqlerrm; end;
  r := public.read_current_field_guide(990002);
  assert (r->'guide'->>'version')::int = 2 and r->'acknowledgedAt' = 'null'::jsonb, 'new version needs new ack';
  begin update public.field_guide_versions set title = 'x' where version = 1; assert false;
  exception when others then assert sqlerrm like '%permission denied%', sqlerrm; end;
  begin delete from public.field_guide_acknowledgements; assert false;
  exception when others then assert sqlerrm like '%permission denied%', sqlerrm; end;
  r := public.read_field_guide_acknowledgements(990001,'admin',1);
  assert jsonb_path_exists(r, '$.technicians[*] ? (@.userId == 990002 && @.acknowledgedAt != null)'), 'report ack';
  assert jsonb_path_exists(r, '$.technicians[*] ? (@.userId == 990003 && @.acknowledgedAt == null)'), 'report missing';
  assert not jsonb_path_exists(r, '$.technicians[*] ? (@.userId == 990004)'), 'inactive excluded';
  r := public.read_field_guide_admin(990001,'admin');
  assert jsonb_array_length(r->'versions') = 2 and (r->'versions'->1->>'acknowledgementCount')::int = 1, 'history';
  assert (select count(*) from public.audit_logs where event_type = 'field_guide') = 3, 'audit rows';
  raise notice 'ALL FIELD GUIDE CHECKS PASSED';
end $$;
reset role;
-- As the owner, the trigger still refuses edits and deletes.
do $$ begin
  begin update public.field_guide_versions set title = 'x' where version = 1; assert false;
  exception when others then assert sqlerrm like '%immutable%', sqlerrm; end;
  begin delete from public.field_guide_acknowledgements; assert false;
  exception when others then assert sqlerrm like '%immutable%', sqlerrm; end;
  raise notice 'OWNER IMMUTABILITY PASSED';
end $$;
-- technician removal keeps the acknowledgement and clears the link
delete from public.technicians where user_id = 990002;
select count(*) as acks_after_tech_delete, count(technician_id) as linked from public.field_guide_acknowledgements;
-- clients cannot touch the tables or functions
set local role authenticated;
select has_table_privilege('public.field_guide_versions','select') as auth_select, has_function_privilege('public.read_current_field_guide(bigint)','execute') as auth_exec;
