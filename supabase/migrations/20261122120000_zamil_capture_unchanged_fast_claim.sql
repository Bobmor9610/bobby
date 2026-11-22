-- Zamil runner speed (R12 follow-up, 2026-11-22). Every captured row used to take the full
-- write path: its own transaction, a SHARE ROW EXCLUSIVE lock on service_orders, the claim,
-- and two lookups (~10 round trips). At ~225 ms VPS→database that is ~21 rows/min.
-- Most nightly rows are unchanged and write nothing to service_orders: they only need the
-- capture watermark to advance.
--
-- This function claims the capture item and confirms, after the claim serializes every captured
-- writer of the identity, that the order row is still the version the runner read (xmin). The
-- runner can then batch unchanged rows in one transaction, without the table lock.
--   'apply' | 'replay' | 'stale': the claim decision, as claim_zamil_capture_item returns it.
--   'changed': the row moved between the runner's read and the claim. The claim is undone
--     (subtransaction), and the runner retries that row on the ordinary locked write path.
create function public.claim_zamil_capture_if_unchanged(
  p_capture_id bigint,
  p_order jsonb,
  p_order_id bigint,
  p_row_version text
) returns text
language plpgsql security invoker set search_path='' as $$
declare decision text;
begin
  if p_order_id is null or coalesce(p_row_version, '') = '' then
    raise exception using errcode='PT400', message='ZAMIL_CAPTURE_FAST_CLAIM_INVALID';
  end if;
  begin
    decision := public.claim_zamil_capture_item(p_capture_id, p_order);
    if decision = 'apply' and not exists (
      select 1 from public.service_orders s where s.id = p_order_id and s.xmin::text = p_row_version
    ) then
      raise exception using errcode='PT409', message='ZAMIL_CAPTURE_FAST_ROW_CHANGED';
    end if;
  exception when sqlstate 'PT409' then
    if sqlerrm = 'ZAMIL_CAPTURE_FAST_ROW_CHANGED' then return 'changed'; end if;
    raise;
  end;
  return decision;
end
$$;

revoke all on function public.claim_zamil_capture_if_unchanged(bigint,jsonb,bigint,text) from public, anon, authenticated;
grant execute on function public.claim_zamil_capture_if_unchanged(bigint,jsonb,bigint,text) to service_role;
