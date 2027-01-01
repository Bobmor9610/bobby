#!/bin/sh
# supabase/tests/run_aw_finance_checks.sh
# Applies the accounting phase-1 migrations and one behavioural check file inside ONE transaction
# that is always rolled back. Local stack only (same guards as run_additional_works_checks.sh).
#   sh supabase/tests/run_aw_finance_checks.sh supabase/tests/aw_finance_schema.sql
#
# A local stack can lag behind the repository. Inside the same rolled-back transaction, every repository
# migration whose version is missing from the local supabase_migrations.schema_migrations (and is not one of
# the accounting MIGRATIONS below) is applied too, everything in filename order. Nothing is ever committed.
# Prerequisite handling: "concurrently" is stripped from index statements (not allowed in a transaction).
# 20261119120000 (recovery-branch message migration) must never be applied and is hard-excluded.
set -e
root="$(cd "$(dirname "$0")/../.." && pwd)"
container="${CONTAINER:-supabase_db_rentit}"
if [ "$container" != "supabase_db_rentit" ]; then echo "refusing non-local RentIT database container" >&2; exit 2; fi
endpoint="${DOCKER_HOST:-$(docker context inspect --format '{{.Endpoints.docker.Host}}')}"
case "$endpoint" in unix://*) ;; *) echo "refusing non-local Docker endpoint" >&2; exit 2 ;; esac
project="$(docker inspect "$container" --format '{{index .Config.Labels "com.supabase.cli.project"}}')"
if [ "$project" != "rentit" ]; then echo "unexpected local Supabase project" >&2; exit 2; fi
check_file="${1:-}"
if [ -z "$check_file" ] || [ ! -f "$check_file" ]; then echo "usage: $0 <check.sql>" >&2; exit 2; fi
FORBIDDEN_VERSION="20261119120000"
MIGRATIONS="
20261209090000_aw_finance_parties.sql
20261209091000_aw_requests.sql
20261209092000_aw_finance_ledger.sql
20261209093000_aw_helpers.sql
20261209093500_fin_party_commands.sql
20261209094000_aw_pricing_commands.sql
20261209094500_aw_buyer_commands.sql
20261209095000_fin_collection_commands.sql
20261209095500_fin_settlement_commands.sql
20261209100000_aw_execution_commands.sql
20261209100500_aw_billing_commands.sql
20261209101000_fin_payout_commands.sql
20261209101500_aw_finance_reads.sql
20261209110000_aw_accountant_alerts.sql
20261209111000_fin_phase1_followup_reads.sql
20261212090000_fin_service_role_lock_grants.sql
20261212150000_einvoice_persistence.sql
20261212160000_installation_pricing_accruals.sql
20261216100000_installation_claim_statements.sql
20261216120000_installation_collections.sql
20261216140000_installation_contractor_settlements.sql
20261216160000_installation_accountant_reads.sql
20261217100000_daftra_client_sync.sql
20261217120000_installation_settlement_read_sources.sql
20261218100000_installation_copper_claims.sql
20261218120000_installation_settings_vat_read.sql
20261219100000_customer_billing_identity.sql
20261223100000_daftra_operations_guardrails.sql
20261224100000_daftra_service_role_grants.sql
"
count_sql="select count(*) from supabase_migrations.schema_migrations"
count_before="$(docker exec "$container" psql -U postgres -d postgres -At -c "$count_sql")"
applied="$(docker exec "$container" psql -U postgres -d postgres -At -c "select version from supabase_migrations.schema_migrations")"
{
  echo "begin;"
  # One pass in filename order: a repository migration newer than the accounting ones may depend on them.
  for path in "$root"/supabase/migrations/*.sql; do
    name="$(basename "$path")"
    version="${name%%_*}"
    if [ "$version" = "$FORBIDDEN_VERSION" ]; then echo "refusing to apply 20261119120000" >&2; continue; fi
    case "
$MIGRATIONS" in *"
$name
"*)
      echo "do \$skip\$ begin if exists (select 1 from supabase_migrations.schema_migrations where version = '$version') then raise exception 'local stack already has $version; run on a stack reset to the previous migration'; end if; end \$skip\$;"
      cat "$path"
      continue ;;
    esac
    # Prerequisites: repository migrations the local stack has not applied yet.
    if printf '%s\n' "$applied" | grep -qx "$version"; then continue; fi
    if grep -qiE '^[[:space:]]*(commit|rollback)[[:space:]]*;' "$path"; then echo "prerequisite $name ends the transaction" >&2; exit 2; fi
    sed -E -e '/^[[:space:]]*begin;[[:space:]]*$/Id' -e 's/create (unique )?index concurrently/create \1index/Ig' "$path"
    echo
  done
  sed -e '/^begin;$/d' -e '/^rollback;$/d' "$check_file"
  echo "rollback;"
} | docker exec -i "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q -At
# Prove nothing persisted: same migration count and no accounting table left behind.
count_after="$(docker exec "$container" psql -U postgres -d postgres -At -c "$count_sql")"
leftover="$(docker exec "$container" psql -U postgres -d postgres -At -c "select to_regclass('public.aw_requests') is not null")"
if [ "$count_after" != "$count_before" ] || [ "$leftover" != "f" ]; then
  echo "LOCAL DATABASE CHANGED: the rolled-back run left state behind (migrations $count_before -> $count_after, aw_requests present: $leftover)" >&2; exit 3
fi
