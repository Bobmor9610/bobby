-- Owner decision 2026-11-22: technicians may add additional works before installation starts,
-- not only on the way or after completion. A new request is accepted on an order assigned to the
-- technician in any open working status: scheduled, assigned, in_transit, delayed or completed.
-- It is still refused on pending (unassigned), canceled, suspended and return_request orders, and
-- the scope check (the order's technician must be the actor or a direct-team member) is unchanged.
-- Only the eligible-status constant changes; CREATE OR REPLACE keeps owner, ACL, security and
-- search_path. The guard refuses to run if the function body is not the reviewed one.
do $aw$
declare
  target regprocedure := 'public.submit_additional_work_request(bigint,jsonb,numeric,text,uuid,text,bigint,text)'::regprocedure;
  old_line constant text := 'eligible_order_statuses constant text[] := array[''in_transit'', ''completed''];';
  new_line constant text := 'eligible_order_statuses constant text[] := array[''scheduled'', ''assigned'', ''in_transit'', ''delayed'', ''completed''];';
  definition text := pg_get_functiondef(target);
begin
  if position(new_line in definition) > 0 then
    return; -- already applied
  end if;
  if (length(definition) - length(replace(definition, old_line, ''))) / length(old_line) <> 1 then
    raise exception 'AW guard: submit_additional_work_request does not hold the reviewed status list exactly once';
  end if;
  execute replace(definition, old_line, new_line);
end
$aw$;
