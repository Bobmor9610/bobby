#!/bin/sh
# Applies both additional-works migrations and runs one behavioural check file
# inside ONE transaction that is always rolled back. Local stack only.
#
#   sh supabase/tests/run_additional_works_checks.sh supabase/tests/additional_works_foundation.sql
#   sh supabase/tests/run_additional_works_checks.sh supabase/tests/additional_works_commands.sql
#
# CONTAINER defaults to the local Supabase database container. Never point this
# at Staging or Production.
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
check_file="${1:-}"
if [ -z "$check_file" ] || [ ! -f "$check_file" ]; then
  echo "usage: $0 <check.sql>" >&2
  exit 2
fi
{
  echo "begin;"
  cat "$root/supabase/migrations/20261111120000_accountant_workspace_role.sql" \
      "$root/supabase/migrations/20261111130000_additional_works_foundation.sql" \
      "$root/supabase/migrations/20261111140000_additional_works_commands.sql"
  sed -e '/^begin;$/d' -e '/^rollback;$/d' "$check_file"
  echo "rollback;"
} | docker exec -i "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q -At
