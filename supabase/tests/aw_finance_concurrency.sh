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
scratch="aw_conc_scratch"
MIGRATIONS="$(sed -n '/^MIGRATIONS="$/,/^"$/p' "$root/supabase/tests/run_aw_finance_checks.sh" | grep -E '^[0-9]{14}_.*\.sql$')"
base() { docker exec -i "$container" psql -U postgres -d postgres -At "$@"; }
q() { docker exec -i "$container" psql -U postgres -d "$scratch" -qAt "$@"; }
count_sql="select count(*) from supabase_migrations.schema_migrations"
count_before="$(base -c "$count_sql")"
applied="$(base -c "select version from supabase_migrations.schema_migrations")"
if [ "$(base -c "select to_regclass('public.aw_requests') is not null")" != "f" ]; then echo "local database already has accounting tables; run on a stale stack" >&2; exit 2; fi
tmp="$(mktemp -d)"
cleanup() {
  rm -rf "$tmp"
  docker exec "$container" psql -U postgres -d postgres -qAt -c "drop database if exists $scratch with (force)" > /dev/null 2>&1 || true
}
trap cleanup EXIT
docker exec "$container" psql -U postgres -d postgres -qAt -c "drop database if exists $scratch with (force)" > /dev/null
docker exec "$container" psql -U postgres -d postgres -qAt -c "create database $scratch" > /dev/null
# Schema-only clone of the local database (read-only on the source).
docker exec "$container" pg_dump -U postgres -d postgres --schema-only > "$tmp/schema.sql"
docker exec -i "$container" psql -U postgres -d "$scratch" -q -v ON_ERROR_STOP=0 < "$tmp/schema.sql" > /dev/null 2> "$tmp/schema.err" || true
# Apply prerequisites and accounting migrations in the scratch database, atomically.
{
  echo "begin;"
  for path in "$root"/supabase/migrations/*.sql; do
    name="$(basename "$path")"; version="${name%%_*}"
    if [ "$version" = "$FORBIDDEN_VERSION" ]; then continue; fi
    case "
$MIGRATIONS
" in *"
$name
"*) continue ;; esac
    if printf '%s\n' "$applied" | grep -qx "$version"; then continue; fi
    if grep -qiE '^[[:space:]]*(commit|rollback)[[:space:]]*;' "$path"; then echo "prerequisite $name ends the transaction" >&2; exit 2; fi
    sed -E -e '/^[[:space:]]*begin;[[:space:]]*$/Id' -e 's/create (unique )?index concurrently/create \1index/Ig' "$path"; echo
  done
  for name in $MIGRATIONS; do cat "$root/supabase/migrations/$name"; echo; done
  echo "commit;"
} | docker exec -i "$container" psql -U postgres -d "$scratch" -v ON_ERROR_STOP=1 -q -At > /dev/null 2> "$tmp/migrate.err" || { cat "$tmp/migrate.err" >&2; echo "scratch migration failed" >&2; exit 1; }
q -v ON_ERROR_STOP=1 < "$root/supabase/tests/aw_finance_concurrency_setup.sql" > "$tmp/setup.out" 2>&1 || { cat "$tmp/setup.out" >&2; echo "fixture setup failed" >&2; exit 1; }
ids="$(sed -n 's/.*NOTICE:  //p' "$tmp/setup.out")"
[ -n "$ids" ] || { echo "setup produced no ids" >&2; exit 1; }
for kv in $ids; do eval "$kv"; done

# race NAME SQL_A SQL_B: A holds its transaction open for 1s; B starts 0.2s later and must serialize behind A.
race() {
  name="$1"
  printf 'begin;\n%s\nselect pg_sleep(1);\ncommit;\n' "$2" | q > "$tmp/$name.a" 2>&1 &
  pid=$!
  sleep 0.2
  printf 'begin;\n%s\ncommit;\n' "$3" | q > "$tmp/$name.b" 2>&1 || true
  wait "$pid" || true
}
fail() { cat "$tmp/$1.a" "$tmp/$1.b" >&2; echo "race $1: FAIL ($2)" >&2; exit 1; }
version() { q -c "select version from public.aw_requests where id = $1"; }

# 1. Two identical-price collections on one request: one receipt, the other is refused.
v="$(version "$req")"
race collection \
  "select public.fin_record_contractor_collection($req, $v, '115.00', now(), gen_random_uuid(), repeat('a', 64), $tmu);" \
  "select public.fin_record_contractor_collection($req, $v, '115.00', now(), gen_random_uuid(), repeat('b', 64), $tmu);"
grep -q 'AW_ALREADY_PAID\|AW_VERSION_CONFLICT' "$tmp/collection.b" || fail collection "second session was not refused"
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
grep -q 'AW_COLLECTION_BLOCKED_PENDING_DECISION\|AW_VERSION_CONFLICT\|AW_AMOUNT_MISMATCH' "$tmp/decision_vs_collection.b" || fail decision_vs_collection "collection ran at the old price"
[ "$(q -c "select count(*) from public.finance_customer_receipts where request_id = $req3")" = "0" ] || fail decision_vs_collection "receipt written"
echo "race decision_vs_collection: ok"

# 4. Two payout batches for the same payable: exactly one active batch item.
t_in="$(q -c "select (public.fin_record_bank_transaction('in', current_date, '115.00', 'CONC-RMT-$req', 'tm', 'contractor_remittance', null, $tm, null, gen_random_uuid(), repeat('f', 64), $acc)->>'id')")"
q -c "select public.fin_match_contractor_remittance($t_in, $req, gen_random_uuid(), repeat('0', 64), $acc);" > /dev/null
pay="$(q -c "select id from public.contractor_payables where request_id = $req")"
race payout_batch \
  "select public.fin_create_payout_batch($tm, array[$pay], '[]', gen_random_uuid(), repeat('0', 63) || '1', $acc);" \
  "select public.fin_create_payout_batch($tm, array[$pay], '[]', gen_random_uuid(), repeat('0', 63) || '2', $acc2);"
grep -q 'FIN_PAYABLE_NOT_READY' "$tmp/payout_batch.b" || fail payout_batch "second batch was not refused"
[ "$(q -c "select count(*) from public.contractor_payout_batch_items where payable_id = $pay and active")" = "1" ] || fail payout_batch "two items"
echo "race payout_batch: ok"

# 5. Two allocations of the same 315.00 transfer (230.00 each): the second must exceed the source.
race allocation \
  "select public.fin_allocate('[{\"kind\":\"bank_transaction\",\"id\":$t_co,\"amount\":\"230.00\"}]', '[{\"externalInvoiceId\":$inv_a,\"amount\":\"230.00\"}]', gen_random_uuid(), repeat('b', 64), $acc);" \
  "select public.fin_allocate('[{\"kind\":\"bank_transaction\",\"id\":$t_co,\"amount\":\"230.00\"}]', '[{\"externalInvoiceId\":$inv_b,\"amount\":\"230.00\"}]', gen_random_uuid(), repeat('c', 64), $acc2);"
grep -q 'FIN_ALLOCATION_EXCEEDS_SOURCE' "$tmp/allocation.b" || fail allocation "second allocation was not refused"
echo "race allocation: ok"

[ "$(q -c "select (public.fin_read_invariants()->>'ok')")" = "true" ] || { echo "invariants failed after races" >&2; exit 1; }
# Prove the original database is untouched.
count_after="$(base -c "$count_sql")"
leftover="$(base -c "select to_regclass('public.aw_requests') is not null")"
if [ "$count_after" != "$count_before" ] || [ "$leftover" != "f" ]; then
  echo "LOCAL DATABASE CHANGED (migrations $count_before -> $count_after, aw_requests present: $leftover)" >&2; exit 3
fi
echo "aw_finance_concurrency: ok"
