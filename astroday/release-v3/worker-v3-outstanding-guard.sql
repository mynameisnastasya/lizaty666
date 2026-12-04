-- Candidate only. Conservative GLOBAL cap on ALL unsettled reservations,
-- including ambiguous ones across dates; not merely today's budget.
BEGIN;
CREATE TABLE IF NOT EXISTS astroday_worker_v3.guard (
 singleton boolean PRIMARY KEY CHECK (singleton),
 max_outstanding_microusd bigint NOT NULL CHECK(max_outstanding_microusd>0)
);
CREATE TABLE IF NOT EXISTS astroday_worker_v3.admin_alerts (
 run_id text PRIMARY KEY REFERENCES astroday_worker_v3.runs(id),
 created_at timestamptz NOT NULL DEFAULT now(),
 state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','sending','sent','review')),
 message_id bigint
);
REVOKE ALL ON astroday_worker_v3.guard,astroday_worker_v3.admin_alerts FROM PUBLIC;
CREATE OR REPLACE FUNCTION astroday_worker_v3.guard_new_run()
RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,astroday_worker_v3 AS $$
DECLARE cap bigint; outstanding numeric;
BEGIN
 -- Advance the row version so a reservation that started under an older
 -- REPEATABLE READ snapshot must retry before it can check the global total.
 UPDATE astroday_worker_v3.guard
 SET max_outstanding_microusd = max_outstanding_microusd
 WHERE singleton
 RETURNING max_outstanding_microusd INTO cap;
 IF NOT FOUND THEN RAISE EXCEPTION 'outstanding_cap_missing'; END IF;
 SELECT COALESCE(sum(reservation_microusd),0) INTO outstanding FROM astroday_worker_v3.runs WHERE settled_at IS NULL;
 IF outstanding+NEW.reservation_microusd>cap THEN RAISE EXCEPTION 'outstanding_cap_reached'; END IF;
 RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS worker_v3_guard_insert ON astroday_worker_v3.runs;
CREATE TRIGGER worker_v3_guard_insert BEFORE INSERT ON astroday_worker_v3.runs FOR EACH ROW EXECUTE FUNCTION astroday_worker_v3.guard_new_run();
CREATE OR REPLACE FUNCTION astroday_worker_v3.queue_attention_alerts()
RETURNS integer LANGUAGE plpgsql SET search_path=pg_catalog,astroday_worker_v3 AS $$
DECLARE n integer;
BEGIN
 INSERT INTO astroday_worker_v3.admin_alerts(run_id)
 SELECT id FROM astroday_worker_v3.runs
 WHERE settled_at IS NULL AND state IN ('uploading','creating','review','blocked_config','blocked_request')
 AND updated_at<=now()-interval '10 minutes'
 ON CONFLICT(run_id) DO NOTHING;
 GET DIAGNOSTICS n=ROW_COUNT;
 RETURN n;
END $$;
REVOKE ALL ON FUNCTION astroday_worker_v3.guard_new_run() FROM PUBLIC;
REVOKE ALL ON FUNCTION astroday_worker_v3.queue_attention_alerts() FROM PUBLIC;
COMMIT;
