-- Behavioural checks for 20261129100000_assistant_tutor.sql. Run only through
-- supabase/tests/run_assistant_tutor_checks.sh, inside a transaction that is rolled back.
do $$
declare
  tech bigint;
  ops bigint;
  cust bigint;
  result jsonb;
  i integer;
begin
  insert into public.users (name, email, password_hash, role, status)
    values ('Tutor Tech', 'tutor.tech@example.invalid', 'x', 'technician', 'active') returning id into tech;
  insert into public.users (name, email, password_hash, role, status)
    values ('Tutor Ops', 'tutor.ops@example.invalid', 'x', 'operations_manager', 'active') returning id into ops;
  insert into public.users (name, email, password_hash, role, status)
    values ('Tutor Customer', 'tutor.customer@example.invalid', 'x', 'customer', 'active') returning id into cust;

  -- Off by default: nothing is counted.
  result := public.claim_assistant_question(tech);
  assert result->>'reason' = 'ASSISTANT_DISABLED', 'disabled by default';
  assert not exists (select 1 from public.assistant_usage_daily), 'a disabled claim counts nothing';

  -- Only active internal users may ask; customers may not.
  begin
    perform public.claim_assistant_question(cust);
    raise exception 'customer was allowed';
  exception when others then
    assert sqlerrm = 'ASSISTANT_ACTOR_INVALID', 'customer refused: ' || sqlerrm;
  end;

  update public.assistant_settings set enabled = true, per_user_daily_limit = 2, system_daily_limit = 3 where id = 1;

  result := public.claim_assistant_question(tech);
  assert (result->>'allowed')::boolean and result->>'provider' = 'workers_ai'
    and result->>'model' = '@cf/google/gemma-4-26b-a4b-it' and (result->>'remainingToday')::int = 1, 'first claim: ' || result::text;
  result := public.claim_assistant_question(tech);
  assert (result->>'remainingToday')::int = 0, 'second claim';
  result := public.claim_assistant_question(tech);
  assert result->>'reason' = 'ASSISTANT_DAILY_LIMIT', 'user limit: ' || result::text;
  assert (select questions from public.assistant_usage_daily where user_id = tech) = 2, 'refused claims are not counted';

  -- The system limit applies across users (2 used, limit 3); staff roles count too.
  result := public.claim_assistant_question(ops);
  assert (result->>'allowed')::boolean, 'third system question';
  result := public.claim_assistant_question(ops);
  assert result->>'reason' = 'ASSISTANT_SYSTEM_LIMIT', 'system limit: ' || result::text;
  assert (select questions from public.assistant_usage_daily where user_id = 0) = 3, 'system total';

  -- The day is the Riyadh day.
  assert (select usage_day from public.assistant_usage_daily where user_id = 0) = (now() at time zone 'Asia/Riyadh')::date, 'Riyadh day';

  -- Settings reject values outside the bounds.
  begin
    update public.assistant_settings set provider = 'other' where id = 1;
    raise exception 'unknown provider accepted';
  exception when check_violation then null;
  end;

  -- Browser roles cannot reach the tables or the function.
  assert not has_table_privilege('authenticated', 'public.assistant_settings', 'select'), 'authenticated cannot read settings';
  assert not has_table_privilege('anon', 'public.assistant_usage_daily', 'select'), 'anon cannot read usage';
  assert not has_function_privilege('authenticated', 'public.claim_assistant_question(bigint)', 'execute'), 'authenticated cannot claim';

  raise notice 'assistant tutor checks passed';
end;
$$;
