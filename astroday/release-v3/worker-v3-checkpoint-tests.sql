-- Run only against isolated CI database.
BEGIN;
INSERT INTO astroday_worker_v3.budget(scope,day,limit_microusd) VALUES('checkpoint-qa','2026-12-01',1000000);
SELECT astroday_worker_v3.reserve_run('checkpoint_qa_01','qa-account','qa-order','qa-rev','checkpoint-qa','2026-12-01','gpt-6.1-terra','2026-12-01','2027-01-01',ARRAY['2026-12-03'::date],400000,'[{"id":"qa-job"}]'::jsonb,'{}');
DO $$
DECLARE r astroday_worker_v3.runs%ROWTYPE;
BEGIN
 IF NOT astroday_worker_v3.checkpoint('checkpoint_qa_01','reserved','uploading') THEN RAISE EXCEPTION 'claim_failed'; END IF;
 IF astroday_worker_v3.checkpoint('checkpoint_qa_01','reserved','uploading') THEN RAISE EXCEPTION 'double_claim'; END IF;
 BEGIN
 PERFORM astroday_worker_v3.checkpoint('checkpoint_qa_01','uploading','file_ready');
 RAISE EXCEPTION 'expected_missing_file';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'missing_provider_file' THEN RAISE; END IF; END;
 PERFORM astroday_worker_v3.checkpoint('checkpoint_qa_01','uploading','file_ready','{"fileId":"file-qa"}');
 PERFORM astroday_worker_v3.checkpoint('checkpoint_qa_01','file_ready','creating');
 PERFORM astroday_worker_v3.checkpoint('checkpoint_qa_01','creating','retry_later','{"resumeState":"file_ready","reason":"retry_later"}');
 BEGIN
 PERFORM astroday_worker_v3.checkpoint('checkpoint_qa_01','retry_later','file_ready');
 RAISE EXCEPTION 'expected_backoff';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'invalid_transition' THEN RAISE; END IF; END;
 UPDATE astroday_worker_v3.runs SET retry_at=now()-interval '1 second' WHERE id='checkpoint_qa_01';
 PERFORM astroday_worker_v3.checkpoint('checkpoint_qa_01','retry_later','file_ready');
 PERFORM astroday_worker_v3.checkpoint('checkpoint_qa_01','file_ready','creating');
 PERFORM astroday_worker_v3.checkpoint('checkpoint_qa_01','creating','submitted','{"batchId":"batch_qa","providerStatus":"validating"}');
 IF astroday_worker_v3.checkpoint('checkpoint_qa_01','creating','submitted','{"batchId":"batch_other"}') THEN RAISE EXCEPTION 'double_submission'; END IF;
 PERFORM astroday_worker_v3.checkpoint('checkpoint_qa_01','submitted','terminal','{"providerStatus":"completed","outputId":"file-result","errorId":null}');
 SELECT * INTO r FROM astroday_worker_v3.runs WHERE id='checkpoint_qa_01';
 IF r.state<>'terminal' OR r.provider_batch_id<>'batch_qa' OR r.provider_file_id<>'file-qa' OR r.output_file_id<>'file-result' OR r.retry_count<>1 THEN RAISE EXCEPTION 'checkpoint_lost'; END IF;
 BEGIN
 PERFORM astroday_worker_v3.checkpoint('checkpoint_qa_01','terminal','reserved');
 RAISE EXCEPTION 'expected_illegal_reset';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'invalid_transition' THEN RAISE; END IF; END;
 RAISE NOTICE 'ASTRODAY checkpoint tests passed';
END $$;
ROLLBACK;
