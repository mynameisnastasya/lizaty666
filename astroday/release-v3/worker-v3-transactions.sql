-- Candidate: apply after worker-v3-schema-candidate.sql in an isolated DB first.
-- Trusted invoker only. Canonical entitlement/profile lock and ready-forecast checks
-- MUST be performed by the caller in the SAME transaction. This is not authorization.
BEGIN;
ALTER TABLE astroday_worker_v3.runs ADD COLUMN IF NOT EXISTS jobs jsonb;
ALTER TABLE astroday_worker_v3.runs ADD COLUMN IF NOT EXISTS claimed_days date[];
ALTER TABLE astroday_worker_v3.runs ADD COLUMN IF NOT EXISTS payload_digest text;
ALTER TABLE astroday_worker_v3.runs ADD COLUMN IF NOT EXISTS period_start date;
ALTER TABLE astroday_worker_v3.runs ADD COLUMN IF NOT EXISTS period_end_exclusive date;

CREATE OR REPLACE FUNCTION astroday_worker_v3.reserve_run(
 p_id text,p_account text,p_entitlement text,p_revision text,p_scope text,p_budget_day date,
 p_model text,p_start date,p_end_exclusive date,p_days date[],p_cost bigint,p_jobs jsonb,p_jsonl text
) RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog,astroday_worker_v3 AS $$
DECLARE d date; prior astroday_worker_v3.runs%ROWTYPE; days_sorted date[]; digest text;
BEGIN
 IF p_id IS NULL OR p_id !~ '^[A-Za-z0-9_-]{8,100}$' OR
    p_account IS NULL OR btrim(p_account)='' OR p_entitlement IS NULL OR btrim(p_entitlement)='' OR
    p_revision IS NULL OR btrim(p_revision)='' OR p_scope IS NULL OR btrim(p_scope)='' OR p_budget_day IS NULL OR
    p_model IS NULL OR btrim(p_model)='' OR p_start IS NULL OR p_end_exclusive IS NULL OR
    p_end_exclusive<=p_start OR p_end_exclusive-p_start>366 OR
    p_days IS NULL OR cardinality(p_days)<1 OR cardinality(p_days)>366 OR
    p_cost IS NULL OR p_cost<=0 OR p_jobs IS NULL OR jsonb_typeof(p_jobs)<>'array' OR
    p_jsonl IS NULL OR octet_length(p_jsonl)<1 OR octet_length(p_jsonl)>20000000
 THEN RAISE EXCEPTION 'invalid_reservation'; END IF;
 IF EXISTS(SELECT 1 FROM unnest(p_days) a(day) WHERE a.day IS NULL OR a.day<p_start OR a.day>=p_end_exclusive)
 OR (SELECT count(DISTINCT a.day) FROM unnest(p_days) a(day))<>cardinality(p_days)
 THEN RAISE EXCEPTION 'invalid_days'; END IF;
 IF jsonb_array_length(p_jobs)<1 THEN RAISE EXCEPTION 'missing_jobs'; END IF;
 SELECT array_agg(a.day ORDER BY a.day) INTO days_sorted FROM unnest(p_days) a(day);
 -- SHA-256 consistency digest, not payment/authentication signature.
 digest=encode(sha256(convert_to(p_jsonl,'UTF8')),'hex');
 PERFORM pg_advisory_xact_lock(hashtextextended('astroday_worker_v3:'||p_account,0));
 SELECT * INTO prior FROM astroday_worker_v3.runs WHERE id=p_id;
 IF FOUND THEN
  IF prior.account_key IS DISTINCT FROM p_account OR prior.entitlement_key IS DISTINCT FROM p_entitlement OR
     prior.profile_revision IS DISTINCT FROM p_revision OR prior.budget_scope IS DISTINCT FROM p_scope OR prior.budget_day IS DISTINCT FROM p_budget_day OR
     prior.model IS DISTINCT FROM p_model OR prior.reservation_microusd IS DISTINCT FROM p_cost OR
     prior.jobs IS DISTINCT FROM p_jobs OR prior.claimed_days IS DISTINCT FROM days_sorted OR
     prior.payload_digest IS DISTINCT FROM digest OR prior.period_start IS DISTINCT FROM p_start OR
     prior.period_end_exclusive IS DISTINCT FROM p_end_exclusive
  THEN RAISE EXCEPTION 'run_id_conflict'; END IF;
  RETURN false;
 END IF;
 IF EXISTS(SELECT 1 FROM astroday_worker_v3.days x
  WHERE x.account_key=p_account AND x.local_day=ANY(p_days))
 THEN RAISE EXCEPTION 'date_already_claimed'; END IF;
 UPDATE astroday_worker_v3.budget SET reserved_microusd=reserved_microusd+p_cost
 WHERE scope=p_scope AND day=p_budget_day
 AND reserved_microusd::numeric+spent_microusd::numeric+p_cost<=limit_microusd;
 IF NOT FOUND THEN RAISE EXCEPTION 'budget_unavailable'; END IF;
 INSERT INTO astroday_worker_v3.runs(id,account_key,entitlement_key,profile_revision,budget_scope,budget_day,model,state,reservation_microusd,jobs,jsonl,claimed_days,payload_digest,period_start,period_end_exclusive)
 VALUES(p_id,p_account,p_entitlement,p_revision,p_scope,p_budget_day,p_model,'reserved',p_cost,p_jobs,p_jsonl,days_sorted,digest,p_start,p_end_exclusive);
 FOREACH d IN ARRAY days_sorted LOOP
  INSERT INTO astroday_worker_v3.days(account_key,local_day,run_id,profile_revision,state)
  VALUES(p_account,d,p_id,p_revision,'reserved');
 END LOOP;
 RETURN true;
END $$;

CREATE OR REPLACE FUNCTION astroday_worker_v3.settle_run(p_id text,p_actual bigint)
RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog,astroday_worker_v3 AS $$
DECLARE r astroday_worker_v3.runs%ROWTYPE; account text;
BEGIN
 IF p_actual IS NULL OR p_actual<0 THEN RAISE EXCEPTION 'invalid_actual_cost'; END IF;
 SELECT account_key INTO account FROM astroday_worker_v3.runs WHERE id=p_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'unknown_run'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('astroday_worker_v3:'||account,0));
 SELECT * INTO r FROM astroday_worker_v3.runs WHERE id=p_id FOR UPDATE;
 IF r.settled_at IS NOT NULL THEN
  IF r.actual_microusd IS DISTINCT FROM p_actual THEN RAISE EXCEPTION 'settlement_conflict'; END IF;
  RETURN false;
 END IF;
 -- The caller must confirm actual provider usage; a timeout is NOT zero cost.
 IF r.state NOT IN ('terminal','imported') THEN RAISE EXCEPTION 'unconfirmed_usage'; END IF;
 UPDATE astroday_worker_v3.budget
 SET reserved_microusd=reserved_microusd-r.reservation_microusd,spent_microusd=spent_microusd+p_actual
 WHERE scope=r.budget_scope AND day=r.budget_day AND reserved_microusd>=r.reservation_microusd;
 IF NOT FOUND THEN RAISE EXCEPTION 'budget_inconsistent'; END IF;
 UPDATE astroday_worker_v3.runs SET actual_microusd=p_actual,settled_at=now(),updated_at=now()
 WHERE id=p_id;
 RETURN true;
END $$;

REVOKE ALL ON FUNCTION astroday_worker_v3.reserve_run(text,text,text,text,text,date,text,date,date,date[],bigint,jsonb,text) FROM PUBLIC;
REVOKE ALL ON FUNCTION astroday_worker_v3.settle_run(text,bigint) FROM PUBLIC;
COMMIT;
