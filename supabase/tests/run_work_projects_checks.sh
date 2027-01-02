#!/bin/sh
# Applies the work projects migrations and runs their behavioural checks inside ONE
# transaction that is always rolled back. Local stack only.
#
#   sh supabase/tests/run_work_projects_checks.sh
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
# A pipeline reports only psql's status, so a missing test file would pass silently.
checks="$root/supabase/tests/work_projects_foundation.sql"
if [ ! -r "$checks" ]; then echo "missing $checks" >&2; exit 2; fi
# Runs after the foundation checks, whose synthetic users and projects it may rely on.
plan2_checks="$root/supabase/tests/work_projects_plan2.sql"
if [ ! -r "$plan2_checks" ]; then echo "missing $plan2_checks" >&2; exit 2; fi
# Runs after the plan 2 checks, whose technician manager it uses.
plan3_checks="$root/supabase/tests/work_projects_plan3.sql"
if [ ! -r "$plan3_checks" ]; then echo "missing $plan3_checks" >&2; exit 2; fi
{
  echo "begin;"
  # The local stack lacks customer_accounts (Staging has it); stub it, rolled back.
  cat <<'SQL'
do $$ begin
  if to_regclass('public.customer_accounts') is null then
    create table public.customer_accounts (id bigint primary key);
  end if;
end $$;
SQL
  for migration in 20261231120000_work_projects_foundation.sql 20261231121000_work_projects_site_commands.sql \
    20270101120000_work_projects_readiness_teams_deliveries.sql 20270101121000_work_projects_readiness_commands.sql \
    20270102120000_work_delivery_over_need_committed.sql \
    20270103120000_work_plan_items.sql 20270103121000_work_plan_commands.sql; do
    if [ -f "$root/supabase/migrations/$migration" ]; then cat "$root/supabase/migrations/$migration"; fi
  done
  cat "$checks" "$plan2_checks" "$plan3_checks"
  echo "rollback;"
} | docker exec -i "$container" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q -At
