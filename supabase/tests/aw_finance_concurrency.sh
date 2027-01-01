#!/bin/sh
# supabase/tests/aw_finance_concurrency.sh
# Two REAL sessions per race. The existing local database is never written: the script clones the schema (pg_dump
# --schema-only, read-only) of the local stack into a throwaway database "aw_conc_scratch" inside the same local
# container, applies the missing prerequisites plus the accounting migrations there (same rules as
# run_aw_finance_checks.sh), commits fixtures there, runs the races, and DROPs the scratch database on exit.
# At the end it proves the original database is unchanged (same checks as run_aw_finance_checks.sh).
# Local stack only. Prints "race <name>: ok" per race; exits non-zero on any failure.
#   sh supabase/tests/aw_finance_concurrency.sh
set -e
root="$(cd "$(dirname "$0")/../.." && pwd)"
container="${CONTAINER:-supabase_db_rentit}"
if [ "$container" != "supabase_db_rentit" ]; then echo "refusing non-local RentIT database container" >&2; exit 2; fi
endpoint="${DOCKER_HOST:-$(docker context inspect --format '{{.Endpoints.docker.Host}}')}"
case "$endpoint" in unix://*) ;; *) echo "refusing non-local Docker endpoint" >&2; exit 2 ;; esac
project="$(docker inspect "$container" --format '{{index .Config.Labels "com.supabase.cli.project"}}')"
if [ "$project" != "rentit" ]; then echo "unexpected local Supabase project" >&2; exit 2; fi
FORBIDDEN_VERSION="20261119120000"
scratch="aw_conc_$$"
MIGRATIONS="$(sed -n '/^MIGRATIONS="$/,/^"$/p' "$root/supabase/tests/run_aw_finance_checks.sh" | grep -E '^[0-9]{14}_.*\.sql$')"
base() { docker exec -i "$container" psql -U postgres -d postgres -At "$@"; }
q() { docker exec -i "$container" psql -U postgres -d "$scratch" -qAt "$@"; }
# Race sessions carry an application_name so the harness can see who waits; VERBOSITY=verbose prints SQLSTATE.
qs() { docker exec -i -e PGAPPNAME="$1" "$container" psql -U postgres -d "$scratch" -qAt -v VERBOSITY=verbose; }
count_sql="select count(*) from supabase_migrations.schema_migrations"
count_before="$(base -c "$count_sql")"
applied="$(base -c "select version from supabase_migrations.schema_migrations")"
if [ "$(base -c "select to_regclass('public.aw_requests') is not null")" != "f" ]; then echo "local database already has accounting tables; run on a stale stack" >&2; exit 2; fi
tmp="$(mktemp -d)"
guard_check() {
  count_after="$(base -c "$count_sql")" || return 1
  leftover="$(base -c "select to_regclass('public.aw_requests') is not null")" || return 1
  if [ "$count_after" != "$count_before" ] || [ "$leftover" != "f" ]; then
    echo "LOCAL DATABASE CHANGED (migrations $count_before -> $count_after, aw_requests present: $leftover)" >&2; return 1
  fi
}
cleanup() {
  rc=$?
  trap - EXIT INT TERM HUP
  jobs -p 2>/dev/null | while read -r j; do kill "$j" 2>/dev/null || true; done
  docker exec "$container" psql -U postgres -d postgres -qAt -c "drop database if exists $scratch with (force)" > /dev/null 2>&1 || true
  if [ "$(base -c "select count(*) from pg_database where datname = '$scratch'" 2>/dev/null)" != "0" ]; then
    echo "WARNING: scratch database $scratch could not be dropped; drop it manually" >&2
  fi
  rm -rf "$tmp"
  if ! guard_check; then rc=3; fi
  exit "$rc"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP
docker exec "$container" psql -U postgres -d postgres -qAt -c "create database $scratch" > /dev/null
# Schema-only clone of the local database (read-only on the source).
docker exec "$container" pg_dump -U postgres -d postgres --schema-only > "$tmp/schema.sql"
docker exec -i "$container" psql -U postgres -d "$scratch" -q -v ON_ERROR_STOP=0 < "$tmp/schema.sql" > /dev/null 2> "$tmp/schema.err" || true
echo "schema clone: $(grep -c 'ERROR' "$tmp/schema.err" || true) restore errors ignored (role ownership and extension statements); first: $(grep -m1 'ERROR' "$tmp/schema.err" | cut -c1-120)" >&2
# Apply prerequisites and accounting migrations in the scratch database, atomically.
{
  echo "begin;"
  # One pass in filename order, as run_aw_finance_checks.sh: a prerequisite newer than the accounting migrations
  # may depend on them (customer_accounts).
  for path in "$root"/supabase/migrations/*.sql; do
    name="$(basename "$path")"; version="${name%%_*}"
    if [ "$version" = "$FORBIDDEN_VERSION" ]; then continue; fi
    case "
$MIGRATIONS
" in *"
$name
"*) cat "$path"; echo; continue ;; esac
    if printf '%s\n' "$applied" | grep -qx "$version"; then continue; fi
    if grep -qiE '^[[:space:]]*(commit|rollback)[[:space:]]*;' "$path"; then echo "prerequisite $name ends the transaction" >&2; exit 2; fi
    sed -E -e '/^[[:space:]]*begin;[[:space:]]*$/Id' -e 's/create (unique )?index concurrently/create \1index/Ig' "$path"; echo
  done
  echo "commit;"
} | docker exec -i "$container" psql -U postgres -d "$scratch" -v ON_ERROR_STOP=1 -q -At > /dev/null 2> "$tmp/migrate.err" || { cat "$tmp/migrate.err" >&2; echo "scratch migration failed" >&2; exit 1; }
q -v ON_ERROR_STOP=1 < "$root/supabase/tests/aw_finance_concurrency_setup.sql" > "$tmp/setup.out" 2>&1 || { cat "$tmp/setup.out" >&2; echo "fixture setup failed" >&2; exit 1; }
ids="$(sed -n 's/.*NOTICE:  //p' "$tmp/setup.out")"
[ -n "$ids" ] || { echo "setup produced no ids" >&2; exit 1; }
for kv in $ids; do eval "$kv"; done

# race NAME SQL_A SQL_B: A runs SQL_A, then holds its transaction until the harness-side loop inside A sees B's backend
# waiting on a lock (pg_stat_activity wait_event_type = 'Lock'), bounded at 5s; then A commits. B is started only once
# A is provably inside its transaction (sleeping). The race fails if B never waited, so it cannot pass vacuously.
race() {
  name="$1"
  hold='do $h$ declare t0 timestamptz := clock_timestamp(); begin loop perform pg_stat_clear_snapshot();
    if exists (select 1 from pg_stat_activity where application_name = '"'conc_b'"' and wait_event_type = '"'Lock'"') then raise notice '"'B_WAITED'"'; exit; end if;
    if clock_timestamp() > t0 + interval '"'5 seconds'"' then raise notice '"'B_NEVER_WAITED'"'; exit; end if; perform pg_sleep(0.05); end loop; end $h$;'
  printf 'begin;\n%s\n%s\ncommit;\n' "$2" "$hold" | qs conc_a > "$tmp/$name.a" 2>&1 &
  pid=$!
  n=0
  until [ "$(q -c "select count(*) from pg_stat_activity where application_name = 'conc_a' and wait_event = 'PgSleep'")" != "0" ]; do
    n=$((n + 1)); [ "$n" -le 100 ] || { cat "$tmp/$name.a" >&2; echo "race $name: FAIL (A never reached its hold)" >&2; exit 1; }
    sleep 0.05
  done
  printf 'begin;\n%s\ncommit;\n' "$3" | qs conc_b > "$tmp/$name.b" 2>&1 || true
  wait "$pid" || true
  grep -q 'B_WAITED' "$tmp/$name.a" || { cat "$tmp/$name.a" "$tmp/$name.b" >&2; echo "race $name: FAIL (B never waited on a lock: no proven overlap)" >&2; exit 1; }
  grep -q '^{' "$tmp/$name.a" && ! grep -q 'ERROR' "$tmp/$name.a" || { cat "$tmp/$name.a" >&2; echo "race $name: FAIL (A did not succeed)" >&2; exit 1; }
}
fail() { cat "$tmp/$1.a" "$tmp/$1.b" >&2; echo "race $1: FAIL ($2)" >&2; exit 1; }
# loser NAME 'CODE: NAME': B must have failed with that exact SQLSTATE and message.
loser() { grep -q "ERROR:  $2" "$tmp/$1.b" || { cat "$tmp/$1.b" >&2; echo "race $1: FAIL (loser did not fail with $2)" >&2; exit 1; }; }
version() { q -c "select version from public.aw_requests where id = $1"; }

# 1. Two identical-price collections on one request: one receipt, the other is refused.
v="$(version "$req")"
race collection \
  "select public.fin_record_contractor_collection($req, $v, '115.00', now(), gen_random_uuid(), repeat('a', 64), $tmu);" \
  "select public.fin_record_contractor_collection($req, $v, '115.00', now(), gen_random_uuid(), repeat('b', 64), $tmu);"
loser collection 'PT409: AW_VERSION_CONFLICT\|PT409: AW_ALREADY_PAID'
[ "$(q -c "select count(*) from public.finance_customer_receipts where request_id = $req and status = 'recorded'")" = "1" ] || fail collection "winner receipt missing"
[ "$(q -c "select count(*) from public.finance_customer_receipts where request_id = $req")" = "1" ] || fail collection "two receipts"
echo "race collection: ok"

# 2. Idempotency race: the same (actor, key, fingerprint) from two sessions yields one effect and one identical result.
v2="$(version "$req2")"; line2="$(q -c "select id from public.aw_request_lines where request_id = $req2")"
idem="select public.aw_decide_pricing($req2, $v2, '[{\"lineId\": $line2, \"discount\": \"approve\"}]', '', '00000000-0000-4000-8000-0000000000aa', repeat('c', 64), $acc);"
race idempotency_replay "$idem" "$idem"
cat "$tmp/idempotency_replay.a" "$tmp/idempotency_replay.b" > "$tmp/idem.all"
[ "$(grep -c 'ERROR' "$tmp/idem.all" || true)" = "0" ] || fail idempotency_replay "a session errored instead of replaying"
[ "$(grep '^{' "$tmp/idem.all" | sed 's/"replayed": [a-z]*/"replayed": x/' | sort -u | wc -l)" = "1" ] || fail idempotency_replay "sessions returned different results"
[ "$(grep -c '^{' "$tmp/idem.all")" = "2" ] || fail idempotency_replay "a session returned nothing"
[ "$(grep -c '"replayed": true' "$tmp/idem.all")" = "1" ] || fail idempotency_replay "exactly one session must be the replay"
[ "$(q -c "select count(*) from public.aw_command_log where idempotency_key = '00000000-0000-4000-8000-0000000000aa'")" = "1" ] || fail idempotency_replay "key logged other than once"
[ "$(q -c "select version from public.aw_requests where id = $req2")" = "$(q -c "select (result->>'version')::int from public.aw_command_log where idempotency_key = '00000000-0000-4000-8000-0000000000aa'")" ] || fail idempotency_replay "request changed after the logged result"
echo "race idempotency_replay: ok"

# 3. Decision and collection race: collection must never run at the pre-decision price.
v3="$(version "$req3")"; line3="$(q -c "select id from public.aw_request_lines where request_id = $req3")"
race decision_vs_collection \
  "select public.aw_decide_pricing($req3, $v3, '[{\"lineId\": $line3, \"discount\": \"approve\"}]', '', gen_random_uuid(), repeat('d', 64), $acc);" \
  "select public.fin_record_contractor_collection($req3, $v3, '115.00', now(), gen_random_uuid(), repeat('e', 64), $tmu);"
loser decision_vs_collection 'PT409: AW_VERSION_CONFLICT'
[ "$(q -c "select (select discount_status from public.aw_request_lines where request_id = $req3 limit 1)")" = "approved" ] || fail decision_vs_collection "decision not applied"
[ "$(q -c "select count(*) from public.finance_customer_receipts where request_id = $req3")" = "0" ] || fail decision_vs_collection "receipt written"
echo "race decision_vs_collection: ok"

# 4. Two payout batches for the same payable: exactly one active batch item.
t_in="$(q -c "select (public.fin_record_bank_transaction('in', current_date, '115.00', 'CONC-RMT-$req', 'tm', 'contractor_remittance', null, $tm, null, gen_random_uuid(), repeat('f', 64), $acc)->>'id')")"
q -c "select public.fin_match_contractor_remittance($t_in, $req, gen_random_uuid(), repeat('0', 64), $acc);" > /dev/null
pay="$(q -c "select id from public.contractor_payables where request_id = $req")"
race payout_batch \
  "select public.fin_create_payout_batch($tm, array[$pay], '[]', gen_random_uuid(), repeat('0', 63) || '1', $acc);" \
  "select public.fin_create_payout_batch($tm, array[$pay], '[]', gen_random_uuid(), repeat('0', 63) || '2', $acc2);"
loser payout_batch 'PT409: FIN_PAYABLE_NOT_READY\|PT409: AW_VERSION_CONFLICT'
[ "$(q -c "select count(*) from public.contractor_payout_batches where contractor_technician_id = $tm")" = "1" ] || fail payout_batch "not exactly one batch"
[ "$(q -c "select count(*) from public.contractor_payout_batch_items where payable_id = $pay and active")" = "1" ] || fail payout_batch "two items"
echo "race payout_batch: ok"

# 5. Two allocations of the same 315.00 transfer (230.00 each): the second must exceed the source.
race allocation \
  "select public.fin_allocate('[{\"kind\":\"bank_transaction\",\"id\":$t_co,\"amount\":\"230.00\"}]', '[{\"externalInvoiceId\":$inv_a,\"amount\":\"230.00\"}]', gen_random_uuid(), repeat('b', 64), $acc);" \
  "select public.fin_allocate('[{\"kind\":\"bank_transaction\",\"id\":$t_co,\"amount\":\"230.00\"}]', '[{\"externalInvoiceId\":$inv_b,\"amount\":\"230.00\"}]', gen_random_uuid(), repeat('c', 64), $acc2);"
loser allocation 'PT409: FIN_ALLOCATION_EXCEEDS_SOURCE'
[ "$(q -c "select count(*) from public.finance_allocations where source_id = $t_co")" = "1" ] || fail allocation "not exactly one allocation of the transfer"
echo "race allocation: ok"

# 6. Two alert sweeps at once: B waits on A's uncommitted claim rows, then skips them. Every pending item is claimed
# once, each claim notifies every active accountant once, and a third sweep finds nothing.
pending="$(q -c "select count(*) from public.finance_alert_claims")"
[ "$pending" = "0" ] || fail alert_claims "claims exist before the race"
race alert_claims "select public.fin_claim_accountant_alerts(200);" "select public.fin_claim_accountant_alerts(200);"
claimed_of() { grep '^{' "$tmp/alert_claims.$1" | sed -n 's/.*"claimed": \([0-9]*\).*/\1/p'; }
a_claimed="$(claimed_of a)"; b_claimed="$(claimed_of b)"
[ -n "$a_claimed" ] && [ -n "$b_claimed" ] || fail alert_claims "a session returned no result"
[ "$a_claimed" -gt 0 ] || fail alert_claims "nothing was pending"
claims="$(q -c "select count(*) from public.finance_alert_claims")"
[ "$claims" = "$((a_claimed + b_claimed))" ] || fail alert_claims "claims $claims differ from reported $a_claimed + $b_claimed"
accountants="$(q -c "select count(*) from public.users u where u.status = 'active' and (u.role = 'accountant' or exists (select 1 from public.user_workspace_roles w where w.user_id = u.id and w.role = 'accountant'))")"
[ "$accountants" -gt 0 ] || fail alert_claims "no active accountant in the fixtures"
[ "$(q -c "select count(*) from public.notifications where kind = 'aw_finance'")" = "$((claims * accountants))" ] || fail alert_claims "notifications are not claims x accountants"
[ "$(q -c "select public.fin_claim_accountant_alerts(200)->>'claimed'")" = "0" ] || fail alert_claims "a third sweep claimed more"
echo "race alert_claims: ok"

# 7. Two company-profile saves at once: the advisory lock (not LOCK TABLE) serialises them; both succeed, versions 1 and 2.
own="$(q -c "insert into public.users (name, email, password_hash, role, status) values ('[CONC] own', 'conc.own.' || extract(epoch from clock_timestamp())::bigint || '@local.test', 'x', 'admin', 'active') returning id;" | head -1)"
q -c "update public.system_authority_grants set revoked_at = now(), revocation_reason = 'local race isolation only' where revoked_at is null; insert into public.system_authority_grants (user_id, authority, grant_reason) values ($own, 'system_owner', 'local race');" > /dev/null
sp="'{\"legalNameAr\": \"شركة الاختبار\", \"legalNameEn\": \"Race Company\", \"vatNumber\": \"313011062100003\", \"crNumber\": \"7050108765\", \"addressLine\": \"شارع\", \"city\": \"الرياض\"}'"
race supplier_profile \
  "select public.fin_save_supplier_profile($sp, gen_random_uuid(), repeat('1', 64), $own);" \
  "select public.fin_save_supplier_profile($sp, gen_random_uuid(), repeat('2', 64), $own);"
grep -q '^{' "$tmp/supplier_profile.b" && ! grep -q 'ERROR' "$tmp/supplier_profile.b" || fail supplier_profile "second save failed"
[ "$(q -c "select string_agg(version::text, ',' order by version) from public.finance_supplier_profiles")" = "1,2" ] || fail supplier_profile "versions are not 1,2"
echo "race supplier_profile: ok"

# 8. E-invoice chain: two documents signed against the same head, committed at once, as the Worker role. The first
# takes ICV 1; the second waits on the unit row, then is refused (EINV_CHAIN_HEAD_MOVED) and stores nothing.
c0='NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ=='
unit="$(q -c "select public.einv_open_unit('sandbox', 'race unit')->>'unitId'")"
q -c "select public.einv_enqueue_issue_job('race:386:a', $req, '386', 'prepayment_received'); select public.einv_enqueue_issue_job('race:386:b', $req, '386', 'prepayment_received');" > /dev/null
einv_commit() { # $1 = suffix, $2 = hash seed
  x="<Invoice>$(printf '%0100d' 0)$1</Invoice>"
  echo "set local role service_role; select public.einv_commit_document('sandbox', $unit, 1, '$c0', encode(sha256('$2'::bytea), 'base64'), 'race:386:$1', 'RACE-$1', gen_random_uuid(), '386', '0200000', $req, null, current_date, time '10:00:00', 100, 15, 115, '$x', encode(sha256(convert_to('$x', 'UTF8')), 'hex'), 'AQID', '1'); reset role;"
}
race einvoice_chain "$(einv_commit a seed-a)" "$(einv_commit b seed-b)"
loser einvoice_chain 'PT409: EINV_CHAIN_HEAD_MOVED'
[ "$(q -c "select count(*) from public.einvoice_documents where unit_id = $unit")" = "1" ] || fail einvoice_chain "document count is not 1"
[ "$(q -c "select last_icv || ':' || (last_hash = encode(sha256('seed-a'::bytea), 'base64')) from public.einvoice_units where id = $unit")" = "1:true" ] || fail einvoice_chain "head is not the winner's"
[ "$(q -c "select status from public.einvoice_issue_jobs where document_key = 'race:386:b'")" = "pending" ] || fail einvoice_chain "loser job changed"
echo "race einvoice_chain: ok"

# 9. Installation capture: two capture runs at once over the same closed Zamil order. The second waits on the first's
# insert (unique order+side) and adds nothing: exactly one claim and one pay accrual, one capture event each.
inst_order="$(q -c "set session_replication_role = replica; insert into public.service_orders (customer_name, phone, address, city, city_code, status, technician_id, ac_type, ac_count, work_type, provider_id, order_source_code, zamil_closure_status, zamil_closed_at, completed_at) values ('[CONC] inst', '0500000000', 'addr', 'Riyadh', 'riyadh', 'completed', $tm, 'split', 2, 'Installation', 'zamil', 'zamil', 'closed', '2026-12-05T10:00:00+03:00', '2026-12-05T09:00:00+03:00') returning id;" | grep -E '^[0-9]+$' | head -1)"
[ -n "$inst_order" ] || { echo "race installation_capture: FAIL (fixture order)" >&2; exit 1; }
race installation_capture "select public.inst_capture_accruals();" "select public.inst_capture_accruals();"
grep -q '^{' "$tmp/installation_capture.b" && ! grep -q 'ERROR' "$tmp/installation_capture.b" || fail installation_capture "second capture failed"
[ "$(q -c "select count(*) from public.installation_accruals where service_order_id = $inst_order")" = "2" ] || fail installation_capture "accrual count is not 2"
[ "$(q -c "select count(*) from public.installation_accrual_events e join public.installation_accruals a on a.id = e.accrual_id where a.service_order_id = $inst_order and e.kind = 'captured'")" = "2" ] || fail installation_capture "capture events are not 2"
echo "race installation_capture: ok"

# 10. Installation claim statement: two sessions issue the same draft. The second waits on the draft's row lock and is
# refused once it sees it issued: one statement number, one charge line for the accrual.
clm_acct="$(q -c "insert into public.customer_accounts (kind, legal_name, vat_status, vat_number, cr_number, address, created_by_user_id, updated_by_user_id) values ('company', '[CONC] Zamil', 'registered', '300000000000093', '1010000093', '{\"city\": \"Dammam\"}', $acc, $acc) returning id;" | grep -E '^[0-9]+$' | head -1)"
q -c "select public.inst_save_entity_source('zamil', $clm_acct, $acc); select public.inst_create_price_rule(jsonb_build_object('side', 'claim', 'workType', 'Installation', 'customerAccountId', $clm_acct, 'basis', 'per_unit', 'amount', '100.00', 'effectiveFrom', '2026-12-01', 'sourceReference', 'race'), gen_random_uuid(), repeat('a', 64), $acc); select public.inst_capture_accruals(); select public.inst_set_claim_cycle($clm_acct, 'weekly', $acc);" > /dev/null
clm_acc="$(q -c "select id || ':' || version from public.installation_accruals where service_order_id = $inst_order and side = 'claim' and status = 'suggested'")"
[ -n "$clm_acc" ] || { echo "race claim_issue: FAIL (fixture accrual)" >&2; exit 1; }
q -c "select public.inst_approve_accruals(jsonb_build_array(jsonb_build_object('id', ${clm_acc%%:*}, 'version', ${clm_acc##*:})), $acc); select public.inst_prepare_claim_drafts();" > /dev/null
clm_draft="$(q -c "select id from public.installation_claim_statements where customer_account_id = $clm_acct and status = 'draft'")"
[ -n "$clm_draft" ] || { echo "race claim_issue: FAIL (no draft)" >&2; exit 1; }
clm_gross="$(q -c "select public.inst_read_claim_statement($clm_draft, $acc)->'totals'->>'grossTotal'")"
race claim_issue \
  "select public.inst_issue_claim_statement($clm_draft, 1, 1, '$clm_gross', gen_random_uuid(), repeat('a', 64), $acc);" \
  "select public.inst_issue_claim_statement($clm_draft, 1, 1, '$clm_gross', gen_random_uuid(), repeat('b', 64), $acc);"
loser claim_issue 'PT409: INST_STATEMENT_ISSUED'
[ "$(q -c "select count(*) from public.installation_claim_statements where customer_account_id = $clm_acct and status = 'issued'")" = "1" ] || fail claim_issue "issued statements are not 1"
[ "$(q -c "select count(*) from public.installation_claim_lines where accrual_id = ${clm_acc%%:*}")" = "1" ] || fail claim_issue "charge lines are not 1"
[ "$(q -c "select last_number from public.installation_claim_counters where series = 'CLM'")" = "1" ] || fail claim_issue "number counter moved twice"
echo "race claim_issue: ok"

# 11. Installation collection: two sessions allocate the same transfer in full to the claim statement of race 10. The
# second waits on the transfer's row lock and is refused once it sees nothing left: the money is used once.
clm_stmt="$(q -c "select id from public.installation_claim_statements where customer_account_id = $clm_acct and status = 'issued'")"
clm_txn="$(q -c "select (public.inst_import_bank_statement(jsonb_build_object('fileSha256', repeat('9', 64), 'fileName', 'race.csv', 'lines', jsonb_build_array(jsonb_build_object('lineNo', 1, 'direction', 'in', 'valueDate', '2026-12-13', 'amount', '$clm_gross', 'reference', 'RACE-COL-1'))), gen_random_uuid(), repeat('a', 64), $acc)->>'importId')" > /dev/null; q -c "select id from public.finance_bank_transactions where bank_reference = 'RACECOL1'")"
[ -n "$clm_txn" ] || { echo "race collection_allocate: FAIL (fixture transfer)" >&2; exit 1; }
race collection_allocate \
  "select public.inst_allocate_collection($clm_txn, $clm_stmt, null, '$clm_gross', gen_random_uuid(), repeat('a', 64), $acc);" \
  "select public.inst_allocate_collection($clm_txn, $clm_stmt, null, '$clm_gross', gen_random_uuid(), repeat('b', 64), $acc);"
loser collection_allocate 'PT409: INST_ALLOCATION_EXCEEDS_SOURCE'
[ "$(q -c "select count(*) from public.installation_collection_allocations where bank_transaction_id = $clm_txn")" = "1" ] || fail collection_allocate "allocations are not 1"
[ "$(q -c "select public.fin_source_available('bank_transaction', $clm_txn)")" = "0.00" ] || fail collection_allocate "transfer not fully used once"
echo "race collection_allocate: ok"

# 12. Installation settlement: the order of races 9-11 is collected; its pay (100.00) and a 10.00 deduction are reserved by
# two sessions at once. The second waits on the settlement's row lock and is refused once it sees it reserved: one
# number, one live line, the deduction used once.
stl_contractor="$(q -c "select contractor_technician_id from public.installation_accruals where service_order_id = $inst_order and side = 'pay'")"
q -c "select public.inst_create_price_rule(jsonb_build_object('side', 'pay', 'workType', 'Installation', 'basis', 'per_order', 'amount', '100.00', 'effectiveFrom', '2026-12-01', 'sourceReference', 'race'), gen_random_uuid(), repeat('a', 64), $acc); select public.inst_capture_accruals();" > /dev/null
stl_acc="$(q -c "select id || ':' || version from public.installation_accruals where service_order_id = $inst_order and side = 'pay' and status = 'suggested'")"
[ -n "$stl_acc" ] && [ -n "$stl_contractor" ] || { echo "race settlement_reserve: FAIL (fixture pay)" >&2; exit 1; }
q -c "select public.inst_approve_accruals(jsonb_build_array(jsonb_build_object('id', ${stl_acc%%:*}, 'version', ${stl_acc##*:})), $acc); select public.inst_record_deduction($stl_contractor, null, '10.00', 'race deduction', '', gen_random_uuid(), repeat('a', 64), $acc);" > /dev/null
stl_draft="$(q -c "insert into public.installation_settlements (contractor_technician_id, period_start, period_end) values ($stl_contractor, '2026-12-01', '2026-12-13') returning id;" | grep -E '^[0-9]+$' | head -1)"
[ "$(q -c "select public.inst_read_settlement($stl_draft, $acc)->>'netTotal'")" = "90.00" ] || { echo "race settlement_reserve: FAIL (preview)" >&2; exit 1; }
race settlement_reserve \
  "select public.inst_reserve_settlement($stl_draft, 1, 1, '90.00', gen_random_uuid(), repeat('a', 64), $acc);" \
  "select public.inst_reserve_settlement($stl_draft, 1, 1, '90.00', gen_random_uuid(), repeat('b', 64), $acc);"
loser settlement_reserve 'PT409: INST_SETTLEMENT_STATE'
[ "$(q -c "select count(*) from public.installation_settlement_lines where accrual_id = ${stl_acc%%:*} and active")" = "1" ] || fail settlement_reserve "live lines are not 1"
[ "$(q -c "select count(*) from public.installation_settlement_deductions where settlement_id = $stl_draft")" = "1" ] || fail settlement_reserve "deduction shares are not 1"
[ "$(q -c "select last_number from public.installation_claim_counters where series = 'STL'")" = "1" ] || fail settlement_reserve "number counter moved twice"
echo "race settlement_reserve: ok"

[ "$(q -c "select (public.fin_read_invariants()->>'ok')")" = "true" ] || { echo "invariants failed after races" >&2; exit 1; }
# Prove the original database is untouched (cleanup repeats this on every failure path).
guard_check || exit 3
echo "aw_finance_concurrency: ok"
