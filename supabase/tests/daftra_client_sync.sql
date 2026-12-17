-- supabase/tests/daftra_client_sync.sql
-- Rolled back by run_aw_finance_checks.sh. Commands run as service_role (the Worker's role).
--   sh supabase/tests/run_aw_finance_checks.sh supabase/tests/daftra_client_sync.sql
-- Daftra client sync D1 (2026-12-17-daftra-client-sync-design.md): mirror, pull runs, matching M1-M5, accountant decisions.
begin;
create temp table fx (name text primary key, id bigint not null) on commit drop;
grant select, insert, update on fx to service_role;
grant select on public.users, public.user_workspace_roles, public.aw_command_log, public.customer_account_events to service_role;

create function pg_temp.expect(p_sql text, p_code text) returns void language plpgsql as $$
declare caught text := '';
begin
  begin execute p_sql; exception when others then caught := sqlerrm; end;
  if caught = '' then raise exception 'expected % but the statement succeeded: %', p_code, p_sql; end if;
  if position(p_code in caught) = 0 then raise exception 'expected %, got "%" for: %', p_code, caught, p_sql; end if;
end;
$$;
create function pg_temp.id(p text) returns bigint language sql stable as $$ select id from fx where name = p $$;
create function pg_temp.link(p_client bigint, p_account text) returns public.daftra_client_links language sql stable as $$
  select * from public.daftra_client_links where daftra_client_id = p_client and customer_account_id = pg_temp.id(p_account) $$;
grant execute on function pg_temp.expect(text, text), pg_temp.id(text), pg_temp.link(bigint, text) to service_role;

set local session_replication_role = replica;
do $$
declare acc bigint; adm bigint; tech bigint; x bigint;
begin
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] acc', 'dft.acc@local.test', 'x', 'accountant', 'active') returning id into acc;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] adm', 'dft.adm@local.test', 'x', 'admin', 'active') returning id into adm;
  insert into public.users (name, email, password_hash, role, status) values ('[CHECK] tech', 'dft.tech@local.test', 'x', 'technician', 'active') returning id into tech;
  insert into fx values ('acc', acc), ('adm', adm), ('tech', tech);
  insert into public.customer_accounts (kind, legal_name, vat_status, vat_number, cr_number, address, created_by_user_id, updated_by_user_id)
    values ('company', '[CHECK] Exact', 'registered', '399990000000013', '7010000001', '{"city": "Dammam"}', acc, acc) returning id into x;
  insert into fx values ('exact', x);
  insert into public.customer_accounts (kind, legal_name, vat_status, vat_number, cr_number, address, created_by_user_id, updated_by_user_id)
    values ('company', '[CHECK] No CR', 'registered', '399990000000023', null, '{"city": "Riyadh"}', acc, acc) returning id into x;
  insert into fx values ('nocr', x);
  insert into public.customer_accounts (kind, legal_name, vat_status, vat_number, cr_number, address, created_by_user_id, updated_by_user_id)
    values ('company', '[CHECK] Group A', 'registered', '399990000000033', '7010000003', '{"city": "Khobar"}', acc, acc) returning id into x;
  insert into fx values ('groupa', x);
  insert into public.customer_accounts (kind, legal_name, vat_status, vat_number, cr_number, address, created_by_user_id, updated_by_user_id)
    values ('company', '[CHECK] Group B', 'registered', '399990000000033', '7010000004', '{"city": "Jubail"}', acc, acc) returning id into x;
  insert into fx values ('groupb', x);
  insert into public.customer_accounts (kind, legal_name, vat_status, address, created_by_user_id, updated_by_user_id)
    values ('company', 'شركة [CHECK] الإعمار المتقدّمة', 'unknown', '{"city": "Qassim"}', acc, acc) returning id into x;
  insert into fx values ('named', x);
  insert into public.customer_accounts (kind, legal_name, vat_status, vat_number, address, created_by_user_id, updated_by_user_id)
    values ('company', '[CHECK] Dup VAT', 'registered', '399990000000053', '{"city": "Hail"}', acc, acc) returning id into x;
  insert into fx values ('dup', x);
end;
$$;
set local session_replication_role = origin;

-- 0. Grants: browsers never execute the new functions or read the tables.
do $$
declare f text;
begin
  foreach f in array array['public.daftra_start_pull(bigint)', 'public.daftra_ingest_clients(bigint, jsonb)',
    'public.daftra_finish_pull(bigint, boolean, text)', 'public.daftra_apply_matching()', 'public.daftra_read_status(bigint)',
    'public.daftra_read_queue(bigint, text, bigint, integer)', 'public.daftra_decide_link(bigint, integer, text, text, bigint)',
    'public.daftra_create_account(bigint, jsonb, uuid, text, bigint, text)'] loop
    if has_function_privilege('authenticated', f, 'execute') or has_function_privilege('anon', f, 'execute') then raise exception 'browser executes %', f; end if;
    if not has_function_privilege('service_role', f, 'execute') then raise exception 'service_role cannot execute %', f; end if;
  end loop;
  if has_table_privilege('authenticated', 'public.daftra_clients', 'select') then raise exception 'browser reads daftra_clients'; end if;
  if has_table_privilege('service_role', 'public.daftra_sync_events', 'update') then raise exception 'events are not append-only'; end if;
end;
$$;

-- 1. Name normalisation: Arabic variants, diacritics, tatweel, legal-form words and punctuation.
do $$
begin
  if public.daftra_norm_name('شركة الإعمار المتقدّمة') <> public.daftra_norm_name('الاعمار  المتقدمه') then raise exception 'arabic variants differ'; end if;
  if public.daftra_norm_name('مؤسسة ـالنورـ') <> 'النور' then raise exception 'tatweel/legal word: %', public.daftra_norm_name('مؤسسة ـالنورـ'); end if;
  if public.daftra_norm_name('ABC Co., Ltd.') <> 'abc' then raise exception 'latin legal words: %', public.daftra_norm_name('ABC Co., Ltd.'); end if;
  if public.daftra_norm_name('') <> '' or public.daftra_norm_name(null) <> '' then raise exception 'empty name'; end if;
end;
$$;

set local role service_role;

-- 2. First pull: one running run at a time; invalid rows refused; the page is counted.
do $$
declare run bigint;
begin
  run := (public.daftra_start_pull(null)->>'runId')::bigint;
  insert into fx values ('run1', run);
  perform pg_temp.expect('select public.daftra_start_pull(null)', 'DAFTRA_PULL_RUNNING');
  perform pg_temp.expect(format('select public.daftra_ingest_clients(%s, %L)', run, '[{"id": 9901, "type": 3, "vatNumber": "123"}]'), 'DAFTRA_ROWS_INVALID');
  perform pg_temp.expect(format('select public.daftra_ingest_clients(%s, %L)', run, '[{"id": "9901"}]'), 'DAFTRA_ROWS_INVALID');
  perform pg_temp.expect(format('select public.daftra_ingest_clients(%s, %L)', run, '{"id": 1}'), 'DAFTRA_ROWS_INVALID');
  perform public.daftra_ingest_clients(run, $j$[
    {"id": 9901, "clientNumber": "000901", "type": 3, "businessName": "[CHECK] Exact Co", "vatNumber": "399990000000013", "crNumber": "7010000001", "address": {"city": "Dammam"}},
    {"id": 9902, "type": 3, "businessName": "[CHECK] No CR", "vatNumber": "399990000000023", "crNumber": "7010000002"},
    {"id": 9903, "type": 3, "businessName": "[CHECK] Group", "vatNumber": "399990000000033", "crNumber": "7010000009"},
    {"id": 9904, "type": 3, "businessName": "[CHECK] الاعمار المتقدمه"},
    {"id": 9905, "type": 2, "businessName": "cash customer"},
    {"id": 9906, "type": 3, "businessName": "[CHECK] Nobody"},
    {"id": 9907, "type": 7, "businessName": "[CHECK] Odd type", "modifiedAt": "2026-12-17T08:00:00Z"},
    {"id": 9909, "type": 3, "businessName": "[CHECK] Dup 1", "vatNumber": "399990000000053"},
    {"id": 9910, "type": 3, "businessName": "[CHECK] Dup 2", "vatNumber": "399990000000053"},
    {"id": 9911, "type": 3, "businessName": "[CHECK] Exact"}
  ]$j$);
  if (select seen from public.daftra_sync_runs where id = run) <> 10 or (select inserted from public.daftra_sync_runs where id = run) <> 10 then
    raise exception 'run counters wrong'; end if;
  if (select client_type from public.daftra_clients where daftra_client_id = 9907) <> 0 then raise exception 'odd type not mapped to 0'; end if;
  perform public.daftra_finish_pull(run, true, '');
  perform pg_temp.expect(format('select public.daftra_finish_pull(%s, true, %L)', run, ''), 'DAFTRA_RUN_NOT_RUNNING');
  perform pg_temp.expect(format('select public.daftra_ingest_clients(%s, %L)', run, '[]'), 'DAFTRA_RUN_NOT_RUNNING');
end;
$$;

-- 3. Matching: M1 and M2 link, M3 needs review for each account of the VAT group, a VAT number shared by two
--    Daftra clients is never linked automatically, M4 suggests, individuals and unmatched businesses get nothing.
--    A second pass changes nothing.
do $$
declare res jsonb;
begin
  res := public.daftra_apply_matching();
  if res <> '{"linked": 2, "suggested": 1, "needsReview": 4, "conflicts": 0, "conflictsCleared": 0}'::jsonb then raise exception 'first pass: %', res; end if;
  if (pg_temp.link(9909, 'dup')).status <> 'needs_review' or (pg_temp.link(9910, 'dup')).status <> 'needs_review' then raise exception 'shared VAT linked'; end if;
  if (pg_temp.link(9901, 'exact')).status <> 'linked' or (pg_temp.link(9901, 'exact')).match_rule <> 'M1' then raise exception 'M1'; end if;
  if (pg_temp.link(9902, 'nocr')).status <> 'linked' or not (pg_temp.link(9902, 'nocr')).cr_missing then raise exception 'M2'; end if;
  if (pg_temp.link(9903, 'groupa')).status <> 'needs_review' or (pg_temp.link(9903, 'groupb')).status <> 'needs_review' then raise exception 'M3'; end if;
  if (pg_temp.link(9904, 'named')).status <> 'suggested' or (pg_temp.link(9904, 'named')).match_rule <> 'M4' then raise exception 'M4'; end if;
  -- 9911 has no VAT number; the account with the same name has one, so the name is not even a suggestion.
  if exists (select 1 from public.daftra_client_links where daftra_client_id in (9905, 9906, 9907, 9911)) then raise exception 'M5 or individual linked'; end if;
  res := public.daftra_apply_matching();
  if res <> '{"linked": 0, "suggested": 0, "needsReview": 0, "conflicts": 0, "conflictsCleared": 0}'::jsonb then raise exception 'second pass: %', res; end if;
  if (select count(*) from public.daftra_sync_events) <> 7 then raise exception 'events: %', (select count(*) from public.daftra_sync_events); end if;
end;
$$;

-- 4. Reads: accountant and admin; a technician is refused; lists and cursors.
do $$
declare s jsonb; q jsonb;
begin
  perform pg_temp.expect(format('select public.daftra_read_status(%s)', pg_temp.id('tech')), 'AW_ACTOR_INVALID');
  s := public.daftra_read_status(pg_temp.id('adm'));
  if s->'counts' <> '{"suggested": 1, "needsReview": 4, "linked": 2, "conflict": 0, "unmatched": 2, "missing": 0, "individuals": 2}'::jsonb then
    raise exception 'status counts: %', s->'counts'; end if;
  if s->'lastRun'->>'status' <> 'complete' or (s->'lastRun'->>'seen')::int <> 10 then raise exception 'last run: %', s->'lastRun'; end if;
  q := public.daftra_read_queue(pg_temp.id('acc'), 'needs_review', null, 1);
  if jsonb_array_length(q->'items') <> 1 or q->'nextCursor' is null then raise exception 'cursor page 1: %', q; end if;
  q := public.daftra_read_queue(pg_temp.id('acc'), 'needs_review', (q->>'nextCursor')::bigint, 1);
  if jsonb_array_length(q->'items') <> 1 or q->'items'->0->'account'->>'legalName' <> '[CHECK] Group B' then raise exception 'cursor page 2: %', q; end if;
  q := public.daftra_read_queue(pg_temp.id('acc'), 'unmatched', null, 50);
  if jsonb_array_length(q->'items') <> 2 or (q->'items'->0->>'daftraClientId')::bigint <> 9906 or q->'nextCursor' <> 'null'::jsonb then
    raise exception 'unmatched: %', q; end if;
  if (public.daftra_read_queue(pg_temp.id('acc'), 'linked', null, 50)->'items'->0->'client'->>'vatNumber') <> '399990000000013' then raise exception 'linked list'; end if;
  perform pg_temp.expect(format('select public.daftra_read_queue(%s, %L, null, 50)', pg_temp.id('acc'), 'everything'), 'AW_QUERY_INVALID');
  perform pg_temp.expect(format('select public.daftra_read_queue(%s, %L, null, 201)', pg_temp.id('acc'), 'linked'), 'AW_QUERY_INVALID');
end;
$$;

-- 5. Decisions: the admin cannot decide; versions are checked; confirming supersedes the other suggestion;
--    reject and unlink need a reason; a rejected pair is never suggested again.
do $$
declare a public.daftra_client_links; b public.daftra_client_links; m public.daftra_client_links; r jsonb;
begin
  a := pg_temp.link(9903, 'groupa'); b := pg_temp.link(9903, 'groupb'); m := pg_temp.link(9904, 'named');
  perform pg_temp.expect(format('select public.daftra_decide_link(%s, %s, %L, null, %s)', a.id, a.version, 'confirm', pg_temp.id('adm')), 'AW_ACTOR_INVALID');
  perform pg_temp.expect(format('select public.daftra_decide_link(%s, %s, %L, null, %s)', a.id, a.version + 1, 'confirm', pg_temp.id('acc')), 'AW_VERSION_CONFLICT');
  perform pg_temp.expect(format('select public.daftra_decide_link(%s, %s, %L, null, %s)', a.id, a.version, 'merge', pg_temp.id('acc')), 'DAFTRA_PAYLOAD_INVALID');
  perform pg_temp.expect(format('select public.daftra_decide_link(%s, %s, %L, null, %s)', a.id, a.version, 'unlink', pg_temp.id('acc')), 'DAFTRA_REASON_REQUIRED');
  perform pg_temp.expect(format('select public.daftra_decide_link(%s, %s, %L, %L, %s)', a.id, a.version, 'unlink', 'not linked yet', pg_temp.id('acc')), 'DAFTRA_LINK_STATE_INVALID');
  r := public.daftra_decide_link(a.id, a.version, 'confirm', null, pg_temp.id('acc'));
  if r->>'status' <> 'linked' or (r->>'version')::int <> a.version + 1 then raise exception 'confirm: %', r; end if;
  if (pg_temp.link(9903, 'groupb')).status <> 'superseded' then raise exception 'other suggestion not superseded'; end if;
  perform pg_temp.expect(format('select public.daftra_decide_link(%s, %s, %L, null, %s)', b.id, b.version + 1, 'confirm', pg_temp.id('acc')), 'DAFTRA_LINK_STATE_INVALID');
  perform pg_temp.expect(format('select public.daftra_decide_link(%s, %s, %L, %L, %s)', m.id, m.version, 'reject', 'ab', pg_temp.id('acc')), 'DAFTRA_REASON_REQUIRED');
  r := public.daftra_decide_link(m.id, m.version, 'reject', 'Different company, same name', pg_temp.id('acc'));
  if r->>'status' <> 'rejected' then raise exception 'reject: %', r; end if;
  if (public.daftra_apply_matching()->>'suggested')::int <> 0 or (pg_temp.link(9904, 'named')).status <> 'rejected' then raise exception 'rejected pair suggested again'; end if;
  if (select count(*) from public.aw_command_log where actor_user_id = pg_temp.id('acc')) <> 0 then raise exception 'decisions used idempotency'; end if;
end;
$$;

-- 6. Second pull: a changed CR turns the active link into a conflict; clients not seen by a COMPLETE run are
--    marked missing; an incomplete run marks nothing; a conflict that agrees again is cleared.
do $$
declare run bigint; res jsonb;
begin
  run := (public.daftra_start_pull(null)->>'runId')::bigint;
  perform public.daftra_ingest_clients(run, $j$[
    {"id": 9901, "type": 3, "businessName": "[CHECK] Exact Co", "vatNumber": "399990000000013", "crNumber": "7010000099"},
    {"id": 9902, "type": 3, "businessName": "[CHECK] No CR", "vatNumber": "399990000000023", "crNumber": "7010000002"},
    {"id": 9903, "type": 3, "businessName": "[CHECK] Group", "vatNumber": "399990000000033", "crNumber": "7010000009"},
    {"id": 9904, "type": 3, "businessName": "[CHECK] الاعمار المتقدمه"},
    {"id": 9905, "type": 2, "businessName": "cash customer"},
    {"id": 9908, "type": 3, "businessName": "[CHECK] New Co", "vatNumber": "399990000000043"}
  ]$j$);
  if (select updated from public.daftra_sync_runs where id = run) <> 1 then raise exception 'updated count: %', (select updated from public.daftra_sync_runs where id = run); end if;
  if (public.daftra_finish_pull(run, true, '')->>'markedMissing')::int <> 5 then raise exception 'missing count'; end if;
  if not (select missing_in_daftra from public.daftra_clients where daftra_client_id = 9906) then raise exception '9906 not missing'; end if;
  res := public.daftra_apply_matching();
  if (res->>'conflicts')::int <> 1 or (pg_temp.link(9901, 'exact')).status <> 'conflict' then raise exception 'conflict: %', res; end if;

  run := (public.daftra_start_pull(null)->>'runId')::bigint;
  perform public.daftra_ingest_clients(run, '[{"id": 9901, "type": 3, "businessName": "[CHECK] Exact Co", "vatNumber": "399990000000013", "crNumber": "7010000001"}]');
  perform public.daftra_finish_pull(run, false, 'DAFTRA_HTTP_429');
  if (select status from public.daftra_sync_runs where id = run) <> 'failed' then raise exception 'failed run status'; end if;
  if (select missing_in_daftra from public.daftra_clients where daftra_client_id = 9902) then raise exception 'incomplete run marked missing'; end if;
  res := public.daftra_apply_matching();
  if (res->>'conflictsCleared')::int <> 1 or (pg_temp.link(9901, 'exact')).status <> 'linked' then raise exception 'conflict not cleared: %', res; end if;
  if (public.daftra_read_status(pg_temp.id('acc'))->'counts'->>'missing')::int <> 5 then raise exception 'missing list count'; end if;
end;
$$;

-- 7. A manual pull may not start within 5 minutes of the previous run; a stale running run is closed first.
do $$
begin
  perform pg_temp.expect(format('select public.daftra_start_pull(%s)', pg_temp.id('tech')), 'AW_ACTOR_INVALID');
  perform pg_temp.expect(format('select public.daftra_start_pull(%s)', pg_temp.id('acc')), 'DAFTRA_PULL_TOO_SOON');
end;
$$;
reset role;
update public.daftra_sync_runs set started_at = started_at - interval '1 hour';
insert into public.daftra_sync_runs (status, started_at) values ('running', now() - interval '40 minutes');
set local role service_role;
do $$
declare run bigint;
begin
  run := (public.daftra_start_pull(pg_temp.id('acc'))->>'runId')::bigint;
  if (select count(*) from public.daftra_sync_runs where status = 'failed' and error_code = 'DAFTRA_PULL_STALE') <> 1 then raise exception 'stale run not closed'; end if;
  perform public.daftra_finish_pull(run, false, '');
  if (select status from public.daftra_sync_runs where id = run) <> 'incomplete' then raise exception 'incomplete status'; end if;
end;
$$;

-- 8. Create an account from a Daftra business: validated by fin_save_customer_account, linked, replay-safe.
do $$
declare key uuid := gen_random_uuid(); fp text := repeat('a', 64); r jsonb; r2 jsonb; payload jsonb;
begin
  payload := '{"kind": "company", "legalName": "[CHECK] New Co", "vatStatus": "registered", "vatNumber": "399990000000043", "address": {"city": "Dammam", "postalCode": "32241"}}';
  perform pg_temp.expect(format('select public.daftra_create_account(%s, %L, %L, %L, %s)', 9908, payload, key, fp, pg_temp.id('adm')), 'AW_ACTOR_INVALID');
  perform pg_temp.expect(format('select public.daftra_create_account(%s, %L, %L, %L, %s)', 9908, payload || '{"kind": "individual"}', key, fp, pg_temp.id('acc')), 'DAFTRA_PAYLOAD_INVALID');
  perform pg_temp.expect(format('select public.daftra_create_account(%s, %L, %L, %L, %s)', 9905, payload, key, fp, pg_temp.id('acc')), 'DAFTRA_CLIENT_NOT_BUSINESS');
  perform pg_temp.expect(format('select public.daftra_create_account(%s, %L, %L, %L, %s)', 9906, payload, key, fp, pg_temp.id('acc')), 'DAFTRA_CLIENT_NOT_BUSINESS');
  perform pg_temp.expect(format('select public.daftra_create_account(%s, %L, %L, %L, %s)', 1, payload, key, fp, pg_temp.id('acc')), 'DAFTRA_CLIENT_NOT_FOUND');
  perform pg_temp.expect(format('select public.daftra_create_account(%s, %L, %L, %L, %s)', 9908, '{"kind": "company", "legalName": "[CHECK] No address"}', gen_random_uuid(), fp, pg_temp.id('acc')), 'FIN_PAYLOAD_INVALID');
  r := public.daftra_create_account(9908, payload, key, fp, pg_temp.id('acc'), 'req-1');
  if r->>'replayed' <> 'false' or r->'link'->>'status' <> 'linked' or r->'link'->>'matchRule' <> 'created' then raise exception 'create: %', r; end if;
  r2 := public.daftra_create_account(9908, payload, key, fp, pg_temp.id('acc'), 'req-1');
  if r2->>'replayed' <> 'true' or r2->'account'->>'id' <> r->'account'->>'id' then raise exception 'replay: %', r2; end if;
  if (select count(*) from public.daftra_client_links where daftra_client_id = 9908) <> 1 then raise exception 'second link'; end if;
  if (select count(*) from public.customer_account_events where customer_account_id = (r->'account'->>'id')::bigint) <> 1 then raise exception 'account events'; end if;
  -- Another account for an already linked client is refused and rolled back whole.
  perform pg_temp.expect(format('select public.daftra_create_account(%s, %L, %L, %L, %s)', 9908,
    '{"kind": "company", "legalName": "[CHECK] Second", "address": {"city": "Riyadh"}}', gen_random_uuid(), repeat('b', 64), pg_temp.id('acc')),
    'DAFTRA_CLIENT_ALREADY_LINKED');
  if exists (select 1 from public.customer_accounts where legal_name = '[CHECK] Second') then raise exception 'refused create left an account'; end if;
end;
$$;

-- 9. Unlink needs a reason; an unlinked pair stays unlinked on the next pass; one active link per side.
do $$
declare l public.daftra_client_links; r jsonb;
begin
  l := pg_temp.link(9902, 'nocr');
  r := public.daftra_decide_link(l.id, l.version, 'unlink', 'Wrong entity', pg_temp.id('acc'));
  if r->>'status' <> 'unlinked' then raise exception 'unlink: %', r; end if;
  perform public.daftra_apply_matching();
  if (pg_temp.link(9902, 'nocr')).status <> 'unlinked' then raise exception 'unlinked pair relinked'; end if;
  perform pg_temp.expect(format('update public.daftra_client_links set status = %L where daftra_client_id = 9903 and customer_account_id = %s',
    'linked', pg_temp.id('groupb')), 'daftra_client_links_client_once');
end;
$$;

-- 10. A confirmed VAT-group link (different CR) is not a conflict; a new Daftra change is; accepting it takes the
--     new values as the snapshot (reason required), so the next pass leaves it linked.
do $$
declare run bigint; l public.daftra_client_links; r jsonb;
begin
  if (pg_temp.link(9903, 'groupa')).status <> 'linked' then raise exception 'VAT-group link flagged'; end if;
  run := (public.daftra_start_pull(null)->>'runId')::bigint;
  perform public.daftra_ingest_clients(run, '[{"id": 9901, "type": 3, "businessName": "[CHECK] Exact Co", "vatNumber": "399990000000013", "crNumber": "7010000077"}]');
  perform public.daftra_finish_pull(run, false, '');
  perform public.daftra_apply_matching();
  l := pg_temp.link(9901, 'exact');
  if l.status <> 'conflict' then raise exception 'no conflict'; end if;
  perform pg_temp.expect(format('select public.daftra_decide_link(%s, %s, %L, null, %s)', l.id, l.version, 'accept', pg_temp.id('acc')), 'DAFTRA_REASON_REQUIRED');
  r := public.daftra_decide_link(l.id, l.version, 'accept', 'CR corrected by the client', pg_temp.id('acc'));
  if r->>'status' <> 'linked' or (pg_temp.link(9901, 'exact')).daftra_cr_at_link <> '7010000077' then raise exception 'accept: %', r; end if;
  if (public.daftra_apply_matching()->>'conflicts')::int <> 0 then raise exception 'accepted link flagged again'; end if;
  l := pg_temp.link(9903, 'groupa');
  perform pg_temp.expect(format('select public.daftra_decide_link(%s, %s, %L, %L, %s)', l.id, l.version, 'accept', 'not a conflict', pg_temp.id('acc')), 'DAFTRA_LINK_STATE_INVALID');
end;
$$;

rollback;
