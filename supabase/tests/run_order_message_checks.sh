#!/bin/sh
# Applies the order message idempotency migration and runs its behavioural checks inside ONE
# transaction that is always rolled back. Local stack only.
#
#   sh supabase/tests/run_order_message_checks.sh
#
# Never point this at Staging or Production.
set -e
root="$(cd "$(dirname "$0")/../.." && pwd)"
container="${CONTAINER:-supabase_db_rentit}"
if [ "$container" != "supabase_db_rentit" ]; then
  echo "refusing non-local RentIT database container" >&2; exit 2
fi
endpoint="${DOCKER_HOST:-$(docker context inspect --format '{{.Endpoints.docker.Host}}')}"
case "$endpoint" in unix://*) ;; *) echo "refusing non-local Docker endpoint" >&2; exit 2 ;; esac
project="$(docker inspect "$container" --format '{{index .Config.Labels "com.supabase.cli.project"}}')"
if [ "$project" != "rentit" ]; then echo "unexpected local Supabase project" >&2; exit 2; fi
{
  echo "begin;"
  cat "$root/supabase/migrations/20261119120000_order_message_idempotency.sql"
  cat "$root/supabase/tests/order_message_idempotency.sql"
  echo "rollback;"
} | docker exec -i "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q -At
