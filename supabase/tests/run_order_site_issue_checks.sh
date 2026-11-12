#!/bin/sh
# Applies the order site issues migration and runs its behavioural checks inside ONE
# transaction that is always rolled back. Local stack only.
#
#   sh supabase/tests/run_order_site_issue_checks.sh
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
  # The lightweight local fixture may predate the existing notification helper.
  # Load only that dependency inside this rolled-back transaction when absent.
  exists="$(docker exec "$container" psql -U postgres -d postgres -Atqc "select to_regprocedure('public.create_operational_notification(bigint,text,text,text,bigint,text)') is not null")"
  if [ "$exists" = "f" ]; then
    sed -n '/^create function public.create_operational_notification(/,/^-- Runs even/p' "$root/supabase/migrations/20261022165650_operational_notification_outbox.sql" | sed '$d'
  fi
  cat "$root/supabase/migrations/20261112160000_order_site_issues.sql"
  cat "$root/supabase/migrations/20261113090000_site_issue_notification_labels.sql"
  cat "$root/supabase/tests/order_site_issues.sql"
  echo "rollback;"
} | docker exec -i "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q -At
