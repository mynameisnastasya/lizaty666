-- Candidate checkpoint migration. Apply after worker-v3-transactions.sql.
BEGIN;
ALTER TABLE astroday_worker_v3.runs ADD COLUMN IF NOT EXISTS retry_count integer NOT NULL DEFAULT 0 CHECK (retry_count BETWEEN 0 AND 3);
CREATE OR REPLACE FUNCTION astroday_worker_v3.checkpoint(p_id text,p_from text,p_to text,p_patch jsonb DEFAULT '{}'::jsonb)
RETURNS boolean LANGUAGE plpgsql SET search_path=pg_catalog,astroday_worker_v3 AS $$
DECLARE r astroday_worker_v3.runs%ROWTYPE;
BEGIN
 IF p_patch IS NULL OR jsonb_typeof(p_patch)<>'object' OR EXISTS (
 SELECT 1 FROM jsonb_object_keys(p_patch) k WHERE k NOT IN ('fileId','batchId','providerStatus','outputId','errorId','resumeState','reason'))
 THEN RAISE EXCEPTION 'invalid_checkpoint_patch'; END IF;
 SELECT * INTO r FROM astroday_worker_v3.runs WHERE id=p_id FOR UPDATE;
 IF NOT FOUND OR r.state IS DISTINCT FROM p_from THEN RETURN false; END IF;
 IF NOT COALESCE(
 (p_from='reserved' AND p_to='uploading') OR
 (p_from='uploading' AND p_to IN ('file_ready','retry_later','blocked_config','blocked_request','review')) OR
 (p_from='file_ready' AND p_to='creating') OR
 (p_from='creating' AND p_to IN ('submitted','retry_later','blocked_config','blocked_request','review')) OR
 (p_from='submitted' AND p_to='terminal') OR
 (p_from='retry_later' AND p_to=r.resume_state AND r.retry_at<=now()),false)
 THEN RAISE EXCEPTION 'invalid_transition'; END IF;
 IF p_to='file_ready' AND p_from='uploading' AND NOT COALESCE(p_patch->>'fileId' ~ '^file[-_][A-Za-z0-9_-]+$',false)
 THEN RAISE EXCEPTION 'missing_provider_file'; END IF;
 IF p_to='submitted' AND NOT COALESCE(p_patch->>'batchId' ~ '^batch_[A-Za-z0-9_-]+$',false)
 THEN RAISE EXCEPTION 'missing_provider_batch'; END IF;
 IF p_to='terminal' AND NOT COALESCE(p_patch->>'providerStatus' IN ('completed','expired','cancelled','failed'),false)
 THEN RAISE EXCEPTION 'not_terminal'; END IF;
 IF p_patch ? 'fileId' AND NOT(p_from='uploading' AND p_to='file_ready') OR
    p_patch ? 'batchId' AND p_to<>'submitted' OR
    (p_patch ? 'outputId' OR p_patch ? 'errorId') AND p_to<>'terminal' OR
    p_patch ? 'providerStatus' AND p_to NOT IN ('submitted','terminal')
 THEN RAISE EXCEPTION 'unexpected_provider_patch'; END IF;
 IF p_to='retry_later' THEN
  IF p_patch->>'resumeState' IS DISTINCT FROM (CASE WHEN p_from='uploading' THEN 'reserved' ELSE 'file_ready' END)
  THEN RAISE EXCEPTION 'invalid_retry_resume'; END IF;
  IF r.retry_count>=3 THEN p_to='review'; END IF;
 END IF;
 UPDATE astroday_worker_v3.runs SET state=p_to,
 provider_file_id=COALESCE(p_patch->>'fileId',provider_file_id),
 provider_batch_id=COALESCE(p_patch->>'batchId',provider_batch_id),
 provider_status=COALESCE(p_patch->>'providerStatus',provider_status),
 output_file_id=CASE WHEN p_to='terminal' THEN p_patch->>'outputId' ELSE output_file_id END,
 error_file_id=CASE WHEN p_to='terminal' THEN p_patch->>'errorId' ELSE error_file_id END,
 resume_state=CASE WHEN p_to='retry_later' THEN p_patch->>'resumeState' ELSE NULL END,
 retry_at=CASE WHEN p_to='retry_later' THEN now()+make_interval(secs=>120*power(2,r.retry_count)::int) ELSE NULL END,
 retry_count=retry_count+CASE WHEN p_to='retry_later' THEN 1 ELSE 0 END,
 reason=CASE WHEN p_to='review' AND r.retry_count>=3 THEN 'retry_limit' ELSE p_patch->>'reason' END,
 updated_at=now() WHERE id=p_id;
 RETURN true;
END $$;
REVOKE ALL ON FUNCTION astroday_worker_v3.checkpoint(text,text,text,jsonb) FROM PUBLIC;
COMMIT;
