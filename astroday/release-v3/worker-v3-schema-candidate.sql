-- Candidate additive migration. NOT applied to live PostgreSQL.
-- Apply only after backup, schema review and tests in an isolated database.
-- Existing client, entitlement, forecast and delivery tables remain untouched.
BEGIN;
CREATE SCHEMA IF NOT EXISTS astroday_worker_v3;
REVOKE ALL ON SCHEMA astroday_worker_v3 FROM PUBLIC;

CREATE TABLE IF NOT EXISTS astroday_worker_v3.budget (
  scope text NOT NULL,
  day date NOT NULL,
  limit_microusd bigint NOT NULL CHECK (limit_microusd >= 0),
  reserved_microusd bigint NOT NULL DEFAULT 0 CHECK (reserved_microusd >= 0),
  spent_microusd bigint NOT NULL DEFAULT 0 CHECK (spent_microusd >= 0),
  PRIMARY KEY(scope,day)
);
CREATE TABLE IF NOT EXISTS astroday_worker_v3.runs (
  id text PRIMARY KEY CHECK (id ~ '^[A-Za-z0-9_-]{8,100}$'),
  account_key text NOT NULL,
  entitlement_key text NOT NULL,
  profile_revision text NOT NULL,
  budget_scope text NOT NULL,
  budget_day date NOT NULL,
  model text NOT NULL,
  state text NOT NULL CHECK (state IN ('reserved','uploading','file_ready','creating','submitted','terminal','imported','retry_later','blocked_config','blocked_request','review','cancelled')),
  reservation_microusd bigint NOT NULL CHECK (reservation_microusd >= 0),
  settled_at timestamptz,
  actual_microusd bigint CHECK (actual_microusd >= 0),
  provider_file_id text,
  provider_batch_id text UNIQUE,
  output_file_id text,
  error_file_id text,
  provider_status text,
  resume_state text,
  reason text,
  retry_at timestamptz,
  jsonl text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(budget_scope,budget_day) REFERENCES astroday_worker_v3.budget(scope,day)
);
CREATE TABLE IF NOT EXISTS astroday_worker_v3.days (
  account_key text NOT NULL,
  local_day date NOT NULL,
  run_id text NOT NULL REFERENCES astroday_worker_v3.runs(id),
  profile_revision text NOT NULL,
  state text NOT NULL CHECK (state IN ('reserved','ready','retry','review','cancelled')),
  result_key text,
  PRIMARY KEY(account_key,local_day),
  CHECK (state <> 'ready' OR result_key IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS worker_v3_runs_state_updated ON astroday_worker_v3.runs(state,updated_at);
CREATE INDEX IF NOT EXISTS worker_v3_days_run ON astroday_worker_v3.days(run_id);
REVOKE ALL ON ALL TABLES IN SCHEMA astroday_worker_v3 FROM PUBLIC;

-- Reserve: application transaction first locks actual verified entitlement, checks
-- dates/profile and existing canonical forecasts, then SELECT budget FOR UPDATE.
-- Insert run and all day claims; any uniqueness conflict rolls back entire reservation.
-- Atomically reserve only if reserved+spent+new <= limit, with integer micro-USD.
-- Reconcile actual usage once, even if some output failed validation. If actual
-- exceeds reservation, record it rather than hiding expense; block future reservations.
-- Never release a reservation after an ambiguous billable POST without reconciliation.
-- Import all valid individual forecasts into existing canonical table with an
-- account-scoped lock and a guarded unique date. Store references in days; finalize
-- run and actual charge together. Retry only failed days after budget reconciliation.
-- No provider key, chat token or raw birth fields in this schema. Payload retention
-- and delete policy must be approved; purge jsonl when terminal import is confirmed.
COMMIT;
