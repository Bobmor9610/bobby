create table if not exists public.order_messages (
  id bigserial primary key,
  order_id bigint not null references public.service_orders(id) on delete cascade,
  body text not null,
  kind text not null default 'note',
  visibility text not null default 'internal',
  actor_user_id bigint,
  actor_name text,
  actor_role text,
  metadata_json jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  constraint order_messages_body_not_blank check (length(btrim(body)) > 0),
  constraint order_messages_kind_check check (kind in ('note', 'system')),
  constraint order_messages_visibility_check check (visibility in ('internal'))
);

create index if not exists idx_order_messages_order_created
  on public.order_messages (order_id, created_at asc, id asc);

create index if not exists idx_order_messages_actor_created
  on public.order_messages (actor_user_id, created_at desc)
  where actor_user_id is not null;

alter table public.order_messages enable row level security;

revoke all on table public.order_messages from anon, authenticated;
grant select, insert, update, delete on table public.order_messages to service_role;
grant usage, select on sequence public.order_messages_id_seq to service_role;
