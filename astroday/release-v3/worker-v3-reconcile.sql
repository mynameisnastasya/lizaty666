-- QA only. Apply after worker-v3-checkpoints.sql. No access to canonical clients.
BEGIN;
ALTER TABLE astroday_worker_v3.runs ADD COLUMN IF NOT EXISTS cleaned_at timestamptz;
CREATE OR REPLACE FUNCTION astroday_worker_v3.adopt_batch(p_id text,p_batch text,p_file text,p_status text)
RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog,astroday_worker_v3 AS $$
BEGIN
 IF p_batch IS NULL OR p_batch !~ '^batch_[A-Za-z0-9_-]+$' OR p_file IS NULL OR p_status IS NULL OR p_status NOT IN ('validating','in_progress','finalizing','completed','failed','expired','cancelling','cancelled') THEN RAISE EXCEPTION 'invalid_provider_batch'; END IF;
 UPDATE astroday_worker_v3.runs SET provider_batch_id=p_batch,provider_status=p_status,state='submitted',reason=NULL,updated_at=now()
 WHERE id=p_id AND state IN ('creating','review') AND updated_at<=now()-interval '10 minutes'
 AND provider_file_id=p_file AND provider_batch_id IS NULL AND settled_at IS NULL;
 RETURN FOUND;
END $$;
CREATE OR REPLACE FUNCTION astroday_worker_v3.release_unsubmitted(p_id text)
RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog,astroday_worker_v3 AS $$
DECLARE r astroday_worker_v3.runs%ROWTYPE; a text;
BEGIN
 SELECT account_key INTO a FROM astroday_worker_v3.runs WHERE id=p_id;
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('astroday_worker_v3:'||a,0));
 SELECT * INTO r FROM astroday_worker_v3.runs WHERE id=p_id FOR UPDATE;
 IF r.state NOT IN ('uploading','review') OR r.updated_at>now()-interval '10 minutes'
 OR r.provider_file_id IS NOT NULL OR r.provider_batch_id IS NOT NULL OR r.settled_at IS NOT NULL THEN RETURN false; END IF;
 -- Batch creation cannot have started without a committed file checkpoint.
 -- Preserve the cancelled run for audit; release only this run's unused date claims.
 IF EXISTS(SELECT 1 FROM astroday_worker_v3.days WHERE run_id=p_id AND state<>'reserved')
 THEN RAISE EXCEPTION 'unexpected_day_state'; END IF;
 UPDATE astroday_worker_v3.budget SET reserved_microusd=reserved_microusd-r.reservation_microusd
 WHERE scope=r.budget_scope AND day=r.budget_day AND reserved_microusd>=r.reservation_microusd;
 IF NOT FOUND THEN RAISE EXCEPTION 'budget_inconsistent'; END IF;
 DELETE FROM astroday_worker_v3.days WHERE run_id=p_id AND state='reserved';
 UPDATE astroday_worker_v3.runs SET state='cancelled',reason='no_batch_submission_possible',settled_at=now(),actual_microusd=0,jsonl=NULL,updated_at=now() WHERE id=p_id;
 RETURN true;
END $$;
CREATE OR REPLACE FUNCTION astroday_worker_v3.mark_cleaned(p_id text)
RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog,astroday_worker_v3 AS $$
BEGIN
 UPDATE astroday_worker_v3.runs SET cleaned_at=now(),jsonl=NULL,updated_at=now()
 WHERE id=p_id AND state='imported' AND settled_at IS NOT NULL AND cleaned_at IS NULL;
 RETURN FOUND;
END $$;
REVOKE ALL ON FUNCTION astroday_worker_v3.adopt_batch(text,text,text,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION astroday_worker_v3.release_unsubmitted(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION astroday_worker_v3.mark_cleaned(text) FROM PUBLIC;
COMMIT;
