BEGIN;
INSERT INTO astroday_worker_v3.guard(singleton,max_outstanding_microusd) VALUES(true,150000);
INSERT INTO astroday_worker_v3.budget(scope,day,limit_microusd) VALUES('cap-qa','2026-12-01',1000000),('cap-qa','2026-12-02',1000000);
SELECT astroday_worker_v3.reserve_run('guard_qa_01','qa-a','qa-order','qa-rev','cap-qa','2026-12-01','gpt-6.1-terra','2026-12-01','2027-01-01',ARRAY['2026-12-03'::date],100000,'[{"id":"qa-a"}]'::jsonb,'{}');
DO $$
BEGIN
 BEGIN
 PERFORM astroday_worker_v3.reserve_run('guard_qa_02','qa-b','qa-order','qa-rev','cap-qa','2026-12-02','gpt-6.1-terra','2026-12-01','2027-01-01',ARRAY['2026-12-04'::date],100000,'[{"id":"qa-b"}]'::jsonb,'{}');
 RAISE EXCEPTION 'expected_cap';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'outstanding_cap_reached' THEN RAISE; END IF; END;
 IF (SELECT reserved_microusd FROM astroday_worker_v3.budget WHERE scope='cap-qa' AND day='2026-12-02')<>0 THEN RAISE EXCEPTION 'failed_reservation_not_rolled_back'; END IF;
 PERFORM astroday_worker_v3.checkpoint('guard_qa_01','reserved','uploading');
 IF astroday_worker_v3.queue_attention_alerts()<>0 THEN RAISE EXCEPTION 'premature_alert'; END IF;
 UPDATE astroday_worker_v3.runs SET updated_at=now()-interval '11 minutes' WHERE id='guard_qa_01';
 IF astroday_worker_v3.queue_attention_alerts()<>1 OR astroday_worker_v3.queue_attention_alerts()<>0 THEN RAISE EXCEPTION 'alert_dedupe'; END IF;
 IF NOT astroday_worker_v3.release_unsubmitted('guard_qa_01') THEN RAISE EXCEPTION 'release_failed'; END IF;
 IF NOT astroday_worker_v3.reserve_run('guard_qa_02','qa-b','qa-order','qa-rev','cap-qa','2026-12-02','gpt-6.1-terra','2026-12-01','2027-01-01',ARRAY['2026-12-04'::date],100000,'[{"id":"qa-b"}]'::jsonb,'{}') THEN RAISE EXCEPTION 'capacity_not_restored'; END IF;
 RAISE NOTICE 'ASTRODAY outstanding cap and alert deduplication passed';
END $$;
ROLLBACK;
