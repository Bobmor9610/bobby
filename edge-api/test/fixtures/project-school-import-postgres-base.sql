create role anon;
create role authenticated;
create role service_role bypassrls;

create table public.users (
  id bigint primary key
);

create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;
