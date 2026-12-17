-- Daftra client sync, D1 (docs/superpowers/specs/2026-12-17-daftra-client-sync-design.md,
-- docs/superpowers/plans/2026-12-17-daftra-client-sync-d1.md).
-- A mirror of Daftra's clients (identity fields only), one-to-one links to customer accounts, the pull runs and the
-- link history. Matching never links on a name: M1/M2 (VAT number, and CR) link automatically, M3 (VAT group)
-- needs review, M4 (no VAT on either side, same normalised name) is a suggestion. Nothing here writes to Daftra.
-- Service-role only; the Worker checks the actor's role first and every function checks it again.

set lock_timeout = '5s';

-- A. Tables -------------------------------------------------------------------------------------------------

create table public.daftra_sync_runs (
  id bigint generated always as identity primary key,
  status text not null default 'running' check (status in ('running', 'complete', 'incomplete', 'failed')),
  triggered_by_user_id bigint references public.users(id) on delete restrict,
  pages integer not null default 0 check (pages >= 0),
  seen integer not null default 0 check (seen >= 0),
  inserted integer not null default 0 check (inserted >= 0),
  updated integer not null default 0 check (updated >= 0),
  error_code text not null default '' check (error_code ~ '^[A-Z0-9_]{0,64}$'),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  check ((status = 'running') = (finished_at is null))
);
-- At most one pull at a time.
create unique index daftra_sync_runs_one_running on public.daftra_sync_runs ((true)) where status = 'running';

create table public.daftra_clients (
  daftra_client_id bigint primary key check (daftra_client_id > 0),
  client_number text not null default '' check (length(client_number) <= 40),
  -- Daftra: 2 individual, 3 business; 0 when Daftra sent something else.
  client_type smallint not null check (client_type in (0, 2, 3)),
  business_name text not null default '' check (length(business_name) <= 300),
  person_name text not null default '' check (length(person_name) <= 300),
  vat_number text check (vat_number ~ '^3[0-9]{13}3$'),
  cr_number text check (cr_number ~ '^[0-9]{10}$'),
  address jsonb not null default '{}'::jsonb check (jsonb_typeof(address) = 'object'),
  norm_name text not null default '',
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{64}$'),
  daftra_modified_at timestamptz,
  first_seen_run_id bigint not null references public.daftra_sync_runs(id) on delete restrict,
  last_seen_run_id bigint not null references public.daftra_sync_runs(id) on delete restrict,
  missing_in_daftra boolean not null default false,
  fetched_at timestamptz not null default now()
);
create index daftra_clients_vat_idx on public.daftra_clients (vat_number) where vat_number is not null;
create index daftra_clients_norm_name_idx on public.daftra_clients (norm_name) where norm_name <> '';

create table public.daftra_client_links (
  id bigint generated always as identity primary key,
  daftra_client_id bigint not null references public.daftra_clients(daftra_client_id) on delete restrict,
  customer_account_id bigint not null references public.customer_accounts(id) on delete restrict,
  match_rule text not null check (match_rule in ('M1', 'M2', 'M3', 'M4', 'created')),
  -- linked and conflict are active links; superseded: another link for the client or the account was confirmed.
  status text not null check (status in ('linked', 'conflict', 'suggested', 'needs_review', 'rejected', 'unlinked', 'superseded')),
  cr_missing boolean not null default false,
  -- The Daftra VAT number and CR when the link became active: a later change in Daftra that matches neither this
  -- snapshot nor the RentIT account is a conflict (a confirmed VAT-group link keeps its different CR).
  daftra_vat_at_link text,
  daftra_cr_at_link text,
  reason text not null default '' check (length(reason) <= 500),
  version integer not null default 1 check (version >= 1),
  decided_by_user_id bigint references public.users(id) on delete restrict,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (daftra_client_id, customer_account_id)
);
create unique index daftra_client_links_client_once on public.daftra_client_links (daftra_client_id) where status in ('linked', 'conflict');
create unique index daftra_client_links_account_once on public.daftra_client_links (customer_account_id) where status in ('linked', 'conflict');
create index daftra_client_links_status_idx on public.daftra_client_links (status, id);

create table public.daftra_sync_events (
  id bigint generated always as identity primary key,
  link_id bigint not null references public.daftra_client_links(id) on delete restrict,
  action text not null check (action in ('auto_linked', 'suggested', 'needs_review', 'confirmed', 'rejected', 'unlinked',
    'superseded', 'conflict', 'conflict_cleared', 'conflict_accepted', 'created')),
  before_status text,
  after_status text not null,
  reason text not null default '' check (length(reason) <= 500),
  actor_user_id bigint references public.users(id) on delete restrict,
  created_at timestamptz not null default now()
);
create index daftra_sync_events_link_idx on public.daftra_sync_events (link_id, id desc);

create trigger daftra_sync_events_append_only before update or delete on public.daftra_sync_events
  for each row execute function public.guard_aw_finance_append_only();

alter table public.daftra_sync_runs enable row level security;
alter table public.daftra_clients enable row level security;
alter table public.daftra_client_links enable row level security;
alter table public.daftra_sync_events enable row level security;
revoke all on public.daftra_sync_runs, public.daftra_clients, public.daftra_client_links, public.daftra_sync_events
  from public, anon, authenticated;
grant select, insert, update on public.daftra_sync_runs, public.daftra_clients, public.daftra_client_links to service_role;
grant select, insert on public.daftra_sync_events to service_role;

-- B. Helpers ------------------------------------------------------------------------------------------------

-- Name used only to SUGGEST a match: lower case, Arabic letter variants unified, diacritics and tatweel removed,
-- punctuation to spaces, legal-form words dropped (listed after the letter mapping: مؤسسة is موسسه here).
create or replace function public.daftra_norm_name(p_name text)
returns text language sql immutable security invoker set search_path = '' as $$
  select coalesce(string_agg(w, ' ' order by ord), '')
  from unnest(regexp_split_to_array(btrim(regexp_replace(
         translate(lower(coalesce(p_name, '')),
           -- أ إ آ ٱ -> ا, ة -> ه, ى -> ي, ؤ -> و, ئ -> ي; tatweel and diacritics (no counterpart) are deleted.
           'أإآٱةىؤئـًٌٍَُِّْٰ', 'ااااهيوي'),
         '[\s\.\,\-\_\(\)\/\\&''"،؛:+]+', ' ', 'g')), ' ')) with ordinality as t(w, ord)
  where w <> '' and w <> all (array['شركه', 'موسسه', 'المحدوده', 'محدوده', 'co', 'company', 'ltd', 'limited', 'llc', 'est', 'inc']);
$$;

create or replace function public.daftra_client_json(c public.daftra_clients)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('daftraClientId', c.daftra_client_id, 'clientNumber', c.client_number, 'type', c.client_type,
    'businessName', c.business_name, 'personName', c.person_name, 'vatNumber', c.vat_number, 'crNumber', c.cr_number,
    'address', c.address, 'missingInDaftra', c.missing_in_daftra, 'daftraModifiedAt', c.daftra_modified_at, 'fetchedAt', c.fetched_at);
$$;

create or replace function public.daftra_account_brief(p_id bigint)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('id', a.id, 'kind', a.kind, 'legalName', a.legal_name, 'legalNameEn', a.legal_name_en,
    'vatNumber', a.vat_number, 'crNumber', a.cr_number, 'status', a.status, 'version', a.version)
  from public.customer_accounts a where a.id = p_id;
$$;

create or replace function public.daftra_link_json(l public.daftra_client_links)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('id', l.id, 'status', l.status, 'matchRule', l.match_rule, 'crMissing', l.cr_missing, 'reason', l.reason,
    'version', l.version, 'decidedAt', l.decided_at, 'createdAt', l.created_at,
    'client', (select public.daftra_client_json(c) from public.daftra_clients c where c.daftra_client_id = l.daftra_client_id),
    'account', public.daftra_account_brief(l.customer_account_id));
$$;

create or replace function public.daftra_log(p_link_id bigint, p_action text, p_before text, p_after text, p_reason text, p_actor bigint)
returns void language sql security invoker set search_path = '' as $$
  insert into public.daftra_sync_events (link_id, action, before_status, after_status, reason, actor_user_id)
  values (p_link_id, p_action, p_before, p_after, left(coalesce(p_reason, ''), 500), p_actor);
$$;

-- C. Pull (system, called by the Worker job) ----------------------------------------------------------------

-- Opens a run. p_triggered_by_user_id is null for the scheduled pull; an accountant's "pull now" may not start
-- within 5 minutes of the previous run. A run left 'running' for 30 minutes is closed as failed first.
create or replace function public.daftra_start_pull(p_triggered_by_user_id bigint)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare run_id bigint;
begin
  if p_triggered_by_user_id is not null then
    perform public.aw_require_actor(p_triggered_by_user_id, array['accountant']);
  end if;
  update public.daftra_sync_runs set status = 'failed', error_code = 'DAFTRA_PULL_STALE', finished_at = now()
    where status = 'running' and started_at < now() - interval '30 minutes';
  if exists (select 1 from public.daftra_sync_runs where status = 'running') then
    raise exception 'DAFTRA_PULL_RUNNING' using errcode = 'PT409';
  end if;
  if p_triggered_by_user_id is not null
     and exists (select 1 from public.daftra_sync_runs where started_at > now() - interval '5 minutes') then
    raise exception 'DAFTRA_PULL_TOO_SOON' using errcode = 'PT409';
  end if;
  insert into public.daftra_sync_runs (triggered_by_user_id) values (p_triggered_by_user_id) returning id into run_id;
  return jsonb_build_object('runId', run_id);
exception when unique_violation then
  raise exception 'DAFTRA_PULL_RUNNING' using errcode = 'PT409';
end;
$$;

-- One page of normalised clients: [{id, clientNumber, type, businessName, personName, vatNumber, crNumber,
-- address, modifiedAt}], at most 1000. The Worker drops invalid VAT/CR values; anything else invalid is refused.
create or replace function public.daftra_ingest_clients(p_run_id bigint, p_rows jsonb)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare r jsonb; new_fp text; old_fp text; ins integer := 0; upd integer := 0; n integer := 0; cid bigint; ctype smallint;
  addr jsonb; bname text; pname text; vat text; cr text;
begin
  if not exists (select 1 from public.daftra_sync_runs where id = p_run_id and status = 'running') then
    raise exception 'DAFTRA_RUN_NOT_RUNNING' using errcode = 'PT409';
  end if;
  if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) > 1000 then
    raise exception 'DAFTRA_ROWS_INVALID' using errcode = 'P0001';
  end if;
  for r in select value from jsonb_array_elements(p_rows) loop
    if jsonb_typeof(r) is distinct from 'object' or jsonb_typeof(r->'id') is distinct from 'number' then
      raise exception 'DAFTRA_ROWS_INVALID' using errcode = 'P0001';
    end if;
    cid := (r->>'id')::bigint;
    ctype := case when r->>'type' in ('2', '3') then (r->>'type')::smallint else 0 end;
    addr := case when jsonb_typeof(r->'address') = 'object' then r->'address' else '{}'::jsonb end;
    bname := left(btrim(coalesce(r->>'businessName', '')), 300);
    pname := left(btrim(coalesce(r->>'personName', '')), 300);
    vat := nullif(btrim(coalesce(r->>'vatNumber', '')), '');
    cr := nullif(btrim(coalesce(r->>'crNumber', '')), '');
    new_fp := encode(sha256(convert_to(jsonb_build_array(ctype, bname, pname, vat, cr, addr)::text, 'UTF8')), 'hex');
    select fingerprint into old_fp from public.daftra_clients where daftra_client_id = cid for update;
    if not found then
      insert into public.daftra_clients (daftra_client_id, client_number, client_type, business_name, person_name, vat_number, cr_number,
        address, norm_name, fingerprint, daftra_modified_at, first_seen_run_id, last_seen_run_id)
      values (cid, left(btrim(coalesce(r->>'clientNumber', '')), 40), ctype, bname, pname, vat, cr, addr,
        public.daftra_norm_name(coalesce(nullif(bname, ''), pname)), new_fp, (r->>'modifiedAt')::timestamptz, p_run_id, p_run_id);
      ins := ins + 1;
    else
      update public.daftra_clients set client_number = left(btrim(coalesce(r->>'clientNumber', '')), 40), client_type = ctype,
        business_name = bname, person_name = pname, vat_number = vat, cr_number = cr, address = addr,
        norm_name = public.daftra_norm_name(coalesce(nullif(bname, ''), pname)), fingerprint = new_fp,
        daftra_modified_at = (r->>'modifiedAt')::timestamptz, last_seen_run_id = p_run_id, missing_in_daftra = false, fetched_at = now()
      where daftra_client_id = cid;
      if old_fp <> new_fp then upd := upd + 1; end if;
    end if;
    n := n + 1;
  end loop;
  update public.daftra_sync_runs set seen = seen + n, inserted = inserted + ins, updated = updated + upd, pages = pages + 1
    where id = p_run_id;
  return jsonb_build_object('seen', n, 'inserted', ins, 'updated', upd);
exception
  when check_violation or invalid_text_representation or invalid_datetime_format or datetime_field_overflow or numeric_value_out_of_range then
    raise exception 'DAFTRA_ROWS_INVALID' using errcode = 'P0001';
end;
$$;

-- Closes a run. Only a complete run (the last page was reached) marks clients it did not see as missing in Daftra.
create or replace function public.daftra_finish_pull(p_run_id bigint, p_complete boolean, p_error_code text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare missing integer := 0;
begin
  if coalesce(p_error_code, '') !~ '^[A-Z0-9_]{0,64}$' then raise exception 'DAFTRA_ROWS_INVALID' using errcode = 'P0001'; end if;
  update public.daftra_sync_runs set status = case when p_complete then 'complete' when coalesce(p_error_code, '') = '' then 'incomplete' else 'failed' end,
    error_code = coalesce(p_error_code, ''), finished_at = now()
    where id = p_run_id and status = 'running';
  if not found then raise exception 'DAFTRA_RUN_NOT_RUNNING' using errcode = 'PT409'; end if;
  if p_complete then
    update public.daftra_clients set missing_in_daftra = true where last_seen_run_id <> p_run_id and not missing_in_daftra;
    get diagnostics missing = row_count;
  end if;
  return jsonb_build_object('runId', p_run_id, 'markedMissing', missing);
end;
$$;

-- D. Matching (system; idempotent) --------------------------------------------------------------------------

create or replace function public.daftra_apply_matching()
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare c public.daftra_clients%rowtype; l public.daftra_client_links%rowtype; a record; link_id bigint;
  n_linked integer := 0; n_suggested integer := 0; n_review integer := 0; n_conflict integer := 0; n_cleared integer := 0;
  vat_accounts integer; mirror_same_vat integer; exact_id bigint; only_id bigint; only_cr text;
begin
  -- Serialise with confirmations: one matching pass at a time.
  perform pg_advisory_xact_lock(hashtextextended('daftra_apply_matching', 0));

  -- 1. Active links whose VAT number or CR now differ become conflicts; conflicts that agree again are cleared.
  for l in select * from public.daftra_client_links where status in ('linked', 'conflict') for update loop
    select x.* into c from public.daftra_clients x where x.daftra_client_id = l.daftra_client_id;
    if exists (select 1 from public.customer_accounts ca where ca.id = l.customer_account_id and (
         (c.vat_number is distinct from l.daftra_vat_at_link and c.vat_number is distinct from ca.vat_number)
         or (c.cr_number is distinct from l.daftra_cr_at_link and c.cr_number is distinct from ca.cr_number))) then
      if l.status = 'linked' then
        update public.daftra_client_links set status = 'conflict', version = version + 1, updated_at = now() where id = l.id;
        perform public.daftra_log(l.id, 'conflict', 'linked', 'conflict', '', null);
        n_conflict := n_conflict + 1;
      end if;
    elsif l.status = 'conflict' then
      update public.daftra_client_links set status = 'linked', version = version + 1, updated_at = now() where id = l.id;
      perform public.daftra_log(l.id, 'conflict_cleared', 'conflict', 'linked', '', null);
      n_cleared := n_cleared + 1;
    end if;
  end loop;

  -- 2. Business clients present in Daftra without an active link.
  for c in select x.* from public.daftra_clients x
           where x.client_type = 3 and not x.missing_in_daftra
             and not exists (select 1 from public.daftra_client_links k where k.daftra_client_id = x.daftra_client_id
                              and k.status in ('linked', 'conflict'))
           order by x.daftra_client_id loop
    if c.vat_number is not null then
      select count(*), min(ca.id) filter (where ca.cr_number is not distinct from c.cr_number and c.cr_number is not null),
             min(ca.id), min(ca.cr_number)
        into vat_accounts, exact_id, only_id, only_cr
        from public.customer_accounts ca where ca.vat_number = c.vat_number;
      select count(*) into mirror_same_vat from public.daftra_clients x
        where x.vat_number = c.vat_number and x.client_type = 3 and not x.missing_in_daftra;
      if exact_id is not null
         and not exists (select 1 from public.daftra_client_links k where k.customer_account_id = exact_id and k.status in ('linked', 'conflict')) then
        -- M1: same VAT number and same CR.
        insert into public.daftra_client_links (daftra_client_id, customer_account_id, match_rule, status, daftra_vat_at_link, daftra_cr_at_link)
          values (c.daftra_client_id, exact_id, 'M1', 'linked', c.vat_number, c.cr_number)
          on conflict (daftra_client_id, customer_account_id) do nothing returning id into link_id;
        if link_id is not null then perform public.daftra_log(link_id, 'auto_linked', null, 'linked', '', null); n_linked := n_linked + 1; end if;
      elsif vat_accounts = 1 and mirror_same_vat = 1 and (c.cr_number is null or only_cr is null)
         and not exists (select 1 from public.daftra_client_links k where k.customer_account_id = only_id and k.status in ('linked', 'conflict')) then
        -- M2: same VAT number, CR missing on one side, the VAT number unique on both sides.
        insert into public.daftra_client_links (daftra_client_id, customer_account_id, match_rule, status, cr_missing,
            daftra_vat_at_link, daftra_cr_at_link)
          values (c.daftra_client_id, only_id, 'M2', 'linked', true, c.vat_number, c.cr_number)
          on conflict (daftra_client_id, customer_account_id) do nothing returning id into link_id;
        if link_id is not null then perform public.daftra_log(link_id, 'auto_linked', null, 'linked', '', null); n_linked := n_linked + 1; end if;
      elsif vat_accounts >= 1 then
        -- M3: same VAT number but a different CR (VAT group), or an ambiguous VAT number: a person decides.
        for a in select ca.id from public.customer_accounts ca where ca.vat_number = c.vat_number order by ca.id loop
          link_id := null;
          insert into public.daftra_client_links (daftra_client_id, customer_account_id, match_rule, status)
            values (c.daftra_client_id, a.id, 'M3', 'needs_review')
            on conflict (daftra_client_id, customer_account_id) do nothing returning id into link_id;
          if link_id is not null then perform public.daftra_log(link_id, 'needs_review', null, 'needs_review', '', null); n_review := n_review + 1; end if;
        end loop;
      end if;
    elsif c.norm_name <> '' then
      -- M4: no VAT number on either side and the same normalised name: a suggestion only.
      for a in select ca.id from public.customer_accounts ca
               where ca.vat_number is null and ca.kind = 'company'
                 and (public.daftra_norm_name(ca.legal_name) = c.norm_name or public.daftra_norm_name(ca.legal_name_en) = c.norm_name)
               order by ca.id loop
        link_id := null;
        insert into public.daftra_client_links (daftra_client_id, customer_account_id, match_rule, status)
          values (c.daftra_client_id, a.id, 'M4', 'suggested')
          on conflict (daftra_client_id, customer_account_id) do nothing returning id into link_id;
        if link_id is not null then perform public.daftra_log(link_id, 'suggested', null, 'suggested', '', null); n_suggested := n_suggested + 1; end if;
      end loop;
    end if;
  end loop;
  return jsonb_build_object('linked', n_linked, 'suggested', n_suggested, 'needsReview', n_review, 'conflicts', n_conflict, 'conflictsCleared', n_cleared);
end;
$$;

-- E. Accountant reads ---------------------------------------------------------------------------------------

create or replace function public.daftra_read_status(p_actor_user_id bigint)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant', 'admin']);
  return jsonb_build_object(
    'lastRun', (select jsonb_build_object('id', r.id, 'status', r.status, 'pages', r.pages, 'seen', r.seen, 'inserted', r.inserted,
        'updated', r.updated, 'errorCode', r.error_code, 'startedAt', r.started_at, 'finishedAt', r.finished_at, 'manual', r.triggered_by_user_id is not null)
      from public.daftra_sync_runs r order by r.id desc limit 1),
    'lastCompleteAt', (select max(r.finished_at) from public.daftra_sync_runs r where r.status = 'complete'),
    'counts', jsonb_build_object(
      'suggested', (select count(*) from public.daftra_client_links where status = 'suggested'),
      'needsReview', (select count(*) from public.daftra_client_links where status = 'needs_review'),
      'linked', (select count(*) from public.daftra_client_links where status = 'linked'),
      'conflict', (select count(*) from public.daftra_client_links where status = 'conflict'),
      'unmatched', (select count(*) from public.daftra_clients x where x.client_type = 3 and not x.missing_in_daftra
        and not exists (select 1 from public.daftra_client_links k where k.daftra_client_id = x.daftra_client_id
                        and k.status in ('linked', 'conflict', 'suggested', 'needs_review'))),
      'missing', (select count(*) from public.daftra_clients where missing_in_daftra),
      'individuals', (select count(*) from public.daftra_clients where client_type <> 3 and not missing_in_daftra)));
end;
$$;

-- Lists: suggested | needs_review | linked | conflict (links, cursor = link id) and unmatched | missing
-- (Daftra clients, cursor = Daftra client id). Ascending, keyset; limit 1-200 (default 50).
create or replace function public.daftra_read_queue(p_actor_user_id bigint, p_list text, p_after_id bigint, p_limit integer)
returns jsonb language plpgsql stable security invoker set search_path = '' as $$
declare lim integer := coalesce(p_limit, 50); items jsonb;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant', 'admin']);
  if lim < 1 or lim > 200 then raise exception 'AW_QUERY_INVALID' using errcode = 'P0001'; end if;
  if p_list in ('suggested', 'needs_review', 'linked', 'conflict') then
    select coalesce(jsonb_agg(public.daftra_link_json(l) order by l.id), '[]'::jsonb) into items
      from (select * from public.daftra_client_links k where k.status = p_list and k.id > coalesce(p_after_id, 0) order by k.id limit lim) l;
  elsif p_list = 'unmatched' then
    select coalesce(jsonb_agg(public.daftra_client_json(x) order by x.daftra_client_id), '[]'::jsonb) into items
      from (select * from public.daftra_clients c where c.client_type = 3 and not c.missing_in_daftra
              and c.daftra_client_id > coalesce(p_after_id, 0)
              and not exists (select 1 from public.daftra_client_links k where k.daftra_client_id = c.daftra_client_id
                              and k.status in ('linked', 'conflict', 'suggested', 'needs_review'))
            order by c.daftra_client_id limit lim) x;
  elsif p_list = 'missing' then
    select coalesce(jsonb_agg(public.daftra_client_json(x) || jsonb_build_object('link',
        (select public.daftra_link_json(k) from public.daftra_client_links k where k.daftra_client_id = x.daftra_client_id
           and k.status in ('linked', 'conflict'))) order by x.daftra_client_id), '[]'::jsonb) into items
      from (select * from public.daftra_clients c where c.missing_in_daftra and c.daftra_client_id > coalesce(p_after_id, 0)
            order by c.daftra_client_id limit lim) x;
  else
    raise exception 'AW_QUERY_INVALID' using errcode = 'P0001';
  end if;
  return jsonb_build_object('list', p_list, 'items', items,
    'nextCursor', case when jsonb_array_length(items) = lim then
      (case when p_list in ('unmatched', 'missing') then items->(lim - 1)->'daftraClientId' else items->(lim - 1)->'id' end) end);
end;
$$;

-- F. Accountant commands ------------------------------------------------------------------------------------

create or replace function public.daftra_decide_link(p_link_id bigint, p_expected_version integer, p_decision text, p_reason text,
  p_actor_user_id bigint)
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare l public.daftra_client_links%rowtype; new_status text; action text; r text := btrim(coalesce(p_reason, ''));
  other record;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  if p_decision not in ('confirm', 'reject', 'unlink', 'accept') then raise exception 'DAFTRA_PAYLOAD_INVALID' using errcode = 'P0001'; end if;
  if p_decision <> 'confirm' and (length(r) < 3 or length(r) > 500) then raise exception 'DAFTRA_REASON_REQUIRED' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(hashtextextended('daftra_apply_matching', 0));
  select * into l from public.daftra_client_links where id = p_link_id for update;
  if not found then raise exception 'DAFTRA_LINK_NOT_FOUND' using errcode = 'P0001'; end if;
  if l.version is distinct from p_expected_version then raise exception 'AW_VERSION_CONFLICT' using errcode = 'PT409'; end if;
  if (p_decision in ('confirm', 'reject') and l.status not in ('suggested', 'needs_review'))
     or (p_decision = 'unlink' and l.status not in ('linked', 'conflict'))
     or (p_decision = 'accept' and l.status <> 'conflict') then
    raise exception 'DAFTRA_LINK_STATE_INVALID' using errcode = 'PT409';
  end if;
  new_status := case p_decision when 'confirm' then 'linked' when 'accept' then 'linked' when 'reject' then 'rejected' else 'unlinked' end;
  action := case p_decision when 'confirm' then 'confirmed' when 'accept' then 'conflict_accepted' when 'reject' then 'rejected' else 'unlinked' end;
  begin
    -- confirm and accept take the Daftra values as they are now as the new snapshot.
    update public.daftra_client_links k set status = new_status, reason = r, version = k.version + 1, decided_by_user_id = p_actor_user_id,
      decided_at = now(), updated_at = now(),
      daftra_vat_at_link = case when p_decision in ('confirm', 'accept') then c.vat_number else k.daftra_vat_at_link end,
      daftra_cr_at_link = case when p_decision in ('confirm', 'accept') then c.cr_number else k.daftra_cr_at_link end
    from public.daftra_clients c where k.id = l.id and c.daftra_client_id = k.daftra_client_id;
  exception when unique_violation then
    raise exception 'DAFTRA_LINK_TAKEN' using errcode = 'PT409';
  end;
  perform public.daftra_log(l.id, action, l.status, new_status, r, p_actor_user_id);
  if p_decision = 'confirm' then
    -- Other open suggestions for the same client or the same account no longer apply.
    for other in select id, status from public.daftra_client_links
                 where id <> l.id and status in ('suggested', 'needs_review')
                   and (daftra_client_id = l.daftra_client_id or customer_account_id = l.customer_account_id) for update loop
      update public.daftra_client_links set status = 'superseded', version = version + 1, updated_at = now() where id = other.id;
      perform public.daftra_log(other.id, 'superseded', other.status, 'superseded', '', p_actor_user_id);
    end loop;
  end if;
  perform public.aw_audit('finance', 'daftra_client_link', l.id, 'Daftra client ' || l.daftra_client_id, action, p_actor_user_id, 'accountant',
    jsonb_build_object('status', l.status), jsonb_build_object('status', new_status, 'customerAccountId', l.customer_account_id), '{}'::jsonb);
  select * into l from public.daftra_client_links where id = l.id;
  return public.daftra_link_json(l);
end;
$$;

-- Creates the RentIT account from a Daftra business client through fin_save_customer_account (its validation,
-- idempotency, events and audit) and links the two. A replay returns the same account and the same link.
create or replace function public.daftra_create_account(p_daftra_client_id bigint, p_payload jsonb, p_idempotency_key uuid,
  p_fingerprint text, p_actor_user_id bigint, p_worker_request_id text default '')
returns jsonb language plpgsql security invoker set search_path = '' set lock_timeout = '3s' as $$
declare c public.daftra_clients%rowtype; account jsonb; account_id bigint; l public.daftra_client_links%rowtype; other record;
begin
  perform public.aw_require_actor(p_actor_user_id, array['accountant']);
  if jsonb_typeof(p_payload) is distinct from 'object' or p_payload->>'kind' is distinct from 'company' then
    raise exception 'DAFTRA_PAYLOAD_INVALID' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('daftra_apply_matching', 0));
  select * into c from public.daftra_clients where daftra_client_id = p_daftra_client_id for update;
  if not found then raise exception 'DAFTRA_CLIENT_NOT_FOUND' using errcode = 'P0001'; end if;
  if c.client_type <> 3 or c.missing_in_daftra then raise exception 'DAFTRA_CLIENT_NOT_BUSINESS' using errcode = 'PT409'; end if;
  account := public.fin_save_customer_account(null, null, p_payload, p_idempotency_key, p_fingerprint, p_actor_user_id, p_worker_request_id);
  account_id := (account->>'id')::bigint;
  select * into l from public.daftra_client_links where daftra_client_id = c.daftra_client_id and status in ('linked', 'conflict');
  if found then
    if l.customer_account_id = account_id then return jsonb_build_object('account', account, 'link', public.daftra_link_json(l), 'replayed', true); end if;
    raise exception 'DAFTRA_CLIENT_ALREADY_LINKED' using errcode = 'PT409';
  end if;
  begin
    insert into public.daftra_client_links (daftra_client_id, customer_account_id, match_rule, status, decided_by_user_id, decided_at,
        daftra_vat_at_link, daftra_cr_at_link)
      values (c.daftra_client_id, account_id, 'created', 'linked', p_actor_user_id, now(), c.vat_number, c.cr_number)
      on conflict (daftra_client_id, customer_account_id) do update set status = 'linked', match_rule = 'created',
        daftra_vat_at_link = excluded.daftra_vat_at_link, daftra_cr_at_link = excluded.daftra_cr_at_link,
        version = public.daftra_client_links.version + 1, decided_by_user_id = p_actor_user_id, decided_at = now(), updated_at = now()
      returning * into l;
  exception when unique_violation then
    raise exception 'DAFTRA_LINK_TAKEN' using errcode = 'PT409';
  end;
  perform public.daftra_log(l.id, 'created', null, 'linked', '', p_actor_user_id);
  for other in select id, status from public.daftra_client_links
               where id <> l.id and status in ('suggested', 'needs_review') and daftra_client_id = c.daftra_client_id for update loop
    update public.daftra_client_links set status = 'superseded', version = version + 1, updated_at = now() where id = other.id;
    perform public.daftra_log(other.id, 'superseded', other.status, 'superseded', '', p_actor_user_id);
  end loop;
  return jsonb_build_object('account', account, 'link', public.daftra_link_json(l), 'replayed', false);
end;
$$;

-- Z. Grants: service_role only. -----------------------------------------------------------------------------
do $$
declare f text;
begin
  foreach f in array array['public.daftra_norm_name(text)', 'public.daftra_client_json(public.daftra_clients)',
    'public.daftra_account_brief(bigint)', 'public.daftra_link_json(public.daftra_client_links)',
    'public.daftra_log(bigint, text, text, text, text, bigint)', 'public.daftra_start_pull(bigint)',
    'public.daftra_ingest_clients(bigint, jsonb)', 'public.daftra_finish_pull(bigint, boolean, text)',
    'public.daftra_apply_matching()', 'public.daftra_read_status(bigint)', 'public.daftra_read_queue(bigint, text, bigint, integer)',
    'public.daftra_decide_link(bigint, integer, text, text, bigint)',
    'public.daftra_create_account(bigint, jsonb, uuid, text, bigint, text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to service_role', f);
  end loop;
end;
$$;
