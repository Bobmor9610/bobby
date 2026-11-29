-- Website assistant for new users (docs/architecture/ai-tutor-assistant-plan-2026-11-29.md).
--
-- The assistant answers "how do I…" questions from the workspace page guides and the field
-- guide only; it never reads orders or customers. This migration holds only its switch, model choice and daily
-- limits, so the owner can turn it off or tighten it without a Worker deploy, and an atomic
-- claim that counts one question against the user's and the whole system's daily limit.
--
-- Nothing here stores a question or an answer.

create table public.assistant_settings (
  id smallint primary key default 1 check (id = 1),
  enabled boolean not null default false,
  provider text not null default 'workers_ai' check (provider in ('workers_ai', 'gemini')),
  model text not null default '@cf/google/gemma-4-26b-a4b-it' check (length(btrim(model)) between 1 and 200),
  -- Questions per user per Riyadh day, and for everyone together. Staging has its own
  -- database, so it sets its own (lower) system limit in its own row.
  per_user_daily_limit integer not null default 20 check (per_user_daily_limit between 0 and 500),
  system_daily_limit integer not null default 250 check (system_daily_limit between 0 and 100000),
  updated_at timestamptz not null default now()
);

insert into public.assistant_settings (id) values (1) on conflict (id) do nothing;

-- One row per Riyadh day and user; user_id 0 is the whole-system total.
create table public.assistant_usage_daily (
  usage_day date not null,
  user_id bigint not null check (user_id >= 0),
  questions integer not null default 0 check (questions >= 0),
  primary key (usage_day, user_id)
);

alter table public.assistant_settings enable row level security;
alter table public.assistant_usage_daily enable row level security;
revoke all on public.assistant_settings, public.assistant_usage_daily from public, anon, authenticated;
grant select on public.assistant_settings to service_role;
grant select, insert, update on public.assistant_usage_daily to service_role;

-- Counts one question for an active internal user (not a customer), or says why not. The system row is locked
-- before the user row in every call, so concurrent claims cannot deadlock. A question is
-- counted when it is claimed: a model failure afterwards still uses it, which also bounds
-- retries.
create or replace function public.claim_assistant_question(p_actor_user_id bigint)
returns jsonb
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  settings public.assistant_settings;
  today date := (now() at time zone 'Asia/Riyadh')::date;
  system_used integer;
  user_used integer;
  -- Same list as ASSISTANT_ROLES in edge-api/src/services/assistantContent.js.
  allowed_roles constant text[] := array['admin', 'operations_manager', 'customer_service', 'accountant', 'excel_uploader', 'technician'];
begin
  if p_actor_user_id is null or p_actor_user_id <= 0 or not exists (
    select 1 from public.users u
    where u.id = p_actor_user_id and u.status = 'active'
      and (u.role = any(allowed_roles) or exists (
        select 1 from public.user_workspace_roles w where w.user_id = u.id and w.role = any(allowed_roles)))
  ) then
    raise exception 'ASSISTANT_ACTOR_INVALID';
  end if;

  select * into settings from public.assistant_settings where id = 1;
  if not found or not settings.enabled then
    return jsonb_build_object('allowed', false, 'reason', 'ASSISTANT_DISABLED');
  end if;

  insert into public.assistant_usage_daily (usage_day, user_id) values (today, 0), (today, p_actor_user_id)
    on conflict (usage_day, user_id) do nothing;
  select questions into system_used from public.assistant_usage_daily
    where usage_day = today and user_id = 0 for update;
  select questions into user_used from public.assistant_usage_daily
    where usage_day = today and user_id = p_actor_user_id for update;

  if system_used >= settings.system_daily_limit then
    return jsonb_build_object('allowed', false, 'reason', 'ASSISTANT_SYSTEM_LIMIT');
  end if;
  if user_used >= settings.per_user_daily_limit then
    return jsonb_build_object('allowed', false, 'reason', 'ASSISTANT_DAILY_LIMIT');
  end if;

  update public.assistant_usage_daily set questions = questions + 1
    where usage_day = today and user_id in (0, p_actor_user_id);

  return jsonb_build_object(
    'allowed', true,
    'provider', settings.provider,
    'model', settings.model,
    'remainingToday', settings.per_user_daily_limit - user_used - 1
  );
end;
$$;

revoke all on function public.claim_assistant_question(bigint) from public, anon, authenticated;
grant execute on function public.claim_assistant_question(bigint) to service_role;
