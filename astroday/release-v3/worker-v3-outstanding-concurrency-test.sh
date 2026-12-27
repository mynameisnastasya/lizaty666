#!/usr/bin/env bash
set -euo pipefail

psql_command=("$@" -X -v ON_ERROR_STOP=1)
"${psql_command[@]}" <<'SQL'
INSERT INTO astroday_worker_v3.guard VALUES(true, 100);
INSERT INTO astroday_worker_v3.budget(scope, day, limit_microusd)
VALUES ('concurrent-test', '2026-12-01', 1000), ('concurrent-test', '2026-12-02', 1000);
SQL

first_output=$(mktemp)
cleanup() {
  wait "${first_pid:-}" 2>/dev/null || true
  rm -f "$first_output"
  "${psql_command[@]}" >/dev/null <<'SQL'
DELETE FROM astroday_worker_v3.runs WHERE id IN ('concurrent_a', 'concurrent_b');
DELETE FROM astroday_worker_v3.budget WHERE scope = 'concurrent-test';
DELETE FROM astroday_worker_v3.guard WHERE singleton;
SQL
}
trap cleanup EXIT

"${psql_command[@]}" >"$first_output" 2>&1 <<'SQL' &
BEGIN;
INSERT INTO astroday_worker_v3.runs(id, account_key, entitlement_key, profile_revision,
  budget_scope, budget_day, model, state, reservation_microusd)
VALUES ('concurrent_a', 'account-a', 'entitlement-a', 'profile-a',
  'concurrent-test', '2026-12-01', 'ci-model', 'reserved', 70);
SELECT pg_advisory_xact_lock(17700001);
SELECT pg_sleep(4);
COMMIT;
SQL
first_pid=$!

for attempt in {1..80}; do
  first_ready=$("${psql_command[@]}" -Atc "SELECT NOT pg_try_advisory_lock(17700001)")
  [[ "$first_ready" == t ]] && break
  sleep 0.05
done
[[ "$first_ready" == t ]]

# This session starts before the first commits, so a plain SELECT FOR UPDATE
# on the unchanged guard row cannot make the first reservation visible here.
set +e
second_output=$("${psql_command[@]}" 2>&1 <<'SQL'
\set VERBOSITY verbose
BEGIN ISOLATION LEVEL REPEATABLE READ;
INSERT INTO astroday_worker_v3.runs(id, account_key, entitlement_key, profile_revision,
  budget_scope, budget_day, model, state, reservation_microusd)
VALUES ('concurrent_b', 'account-b', 'entitlement-b', 'profile-b',
  'concurrent-test', '2026-12-02', 'ci-model', 'reserved', 70);
COMMIT;
SQL
)
second_status=$?
set -e
if ! wait "$first_pid"; then
  cat "$first_output"
  exit 1
fi
if [[ "$second_status" == 0 ]] || [[ "$second_output" != *40001* ]]; then
  printf 'Expected serialization failure for the second reservation.\n%s\n' "$second_output" >&2
  exit 1
fi

outstanding=$("${psql_command[@]}" -Atc "SELECT sum(reservation_microusd) FROM astroday_worker_v3.runs WHERE settled_at IS NULL")
[[ "$outstanding" == 70 ]]
printf 'ASTRODAY concurrent cross-day outstanding cap passed\n'
