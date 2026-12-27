-- Disposable PostgreSQL only.
BEGIN;
INSERT INTO astroday_worker_v3.budget(scope,day,limit_microusd) VALUES('qa','2026-12-01',1000000);
DO $$
DECLARE ok boolean; b astroday_worker_v3.budget%ROWTYPE;
BEGIN
 SELECT astroday_worker_v3.reserve_run('synthetic_run_01','qa-owner','qa-order','qa-profile','qa','2026-12-01','gpt-6.1-terra','2026-12-01','2027-01-01',ARRAY['2026-12-01'::date,'2026-12-02'::date],400000,'[{"id":"qa-job"}]'::jsonb,'{}') INTO ok;
 IF NOT ok THEN RAISE EXCEPTION 'reservation_not_created'; END IF;
 IF (SELECT count(*) FROM astroday_worker_v3.days WHERE run_id='synthetic_run_01')<>2 THEN RAISE EXCEPTION 'day_claims'; END IF;
 SELECT astroday_worker_v3.reserve_run('synthetic_run_01','qa-owner','qa-order','qa-profile','qa','2026-12-01','gpt-6.1-terra','2026-12-01','2027-01-01',ARRAY['2026-12-02'::date,'2026-12-01'::date],400000,'[{"id":"qa-job"}]'::jsonb,'{}') INTO ok;
 IF ok THEN RAISE EXCEPTION 'replay_reserved_again'; END IF;
 BEGIN
 PERFORM astroday_worker_v3.reserve_run('synthetic_run_01','qa-owner','qa-order','qa-profile','qa','2026-12-01','gpt-6.1-terra','2026-12-01','2027-01-01',ARRAY['2026-12-02'::date],400000,'[{"id":"qa-job"}]'::jsonb,'{}');
 RAISE EXCEPTION 'expected_conflict';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'run_id_conflict' THEN RAISE; END IF; END;
 BEGIN
 PERFORM astroday_worker_v3.reserve_run('synthetic_run_01','qa-owner','qa-order','qa-profile','qa','2026-12-01','gpt-6.1-terra','2026-12-01','2027-01-01',ARRAY['2026-12-01'::date,'2026-12-02'::date],400000,'[{"id":"qa-job"}]'::jsonb,'{"changed":true}');
 RAISE EXCEPTION 'expected_payload_conflict';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'run_id_conflict' THEN RAISE; END IF; END;
 BEGIN
 PERFORM astroday_worker_v3.reserve_run('synthetic_run_02','qa-owner','qa-order','qa-profile','qa','2026-12-01','gpt-6.1-terra','2026-12-01','2027-01-01',ARRAY['2026-12-02'::date],100000,'[{"id":"qa-job2"}]'::jsonb,'{}');
 RAISE EXCEPTION 'expected_duplicate';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'date_already_claimed' THEN RAISE; END IF; END;
 BEGIN
 PERFORM astroday_worker_v3.reserve_run('synthetic_run_03','qa-owner2','qa-order2','qa-profile','qa','2026-12-01','gpt-6.1-terra','2026-12-01','2027-01-01',ARRAY['2026-12-02'::date],700000,'[{"id":"qa-job3"}]'::jsonb,'{}');
 RAISE EXCEPTION 'expected_budget_guard';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'budget_unavailable' THEN RAISE; END IF; END;
 BEGIN
 PERFORM astroday_worker_v3.reserve_run('synthetic_run_04','qa-owner','qa-order','qa-profile','qa','2026-12-01','gpt-6.1-terra','2026-12-01','2027-01-01',ARRAY['2027-01-01'::date],100000,'[{"id":"qa-job4"}]'::jsonb,'{}');
 RAISE EXCEPTION 'expected_date_guard';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'invalid_days' THEN RAISE; END IF; END;
 BEGIN
 PERFORM astroday_worker_v3.settle_run('synthetic_run_01',100000);
 RAISE EXCEPTION 'expected_unconfirmed';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'unconfirmed_usage' THEN RAISE; END IF; END;
 UPDATE astroday_worker_v3.runs SET state='terminal' WHERE id='synthetic_run_01';
 IF NOT astroday_worker_v3.settle_run('synthetic_run_01',450000) THEN RAISE EXCEPTION 'settlement_failed'; END IF;
 IF astroday_worker_v3.settle_run('synthetic_run_01',450000) THEN RAISE EXCEPTION 'settlement_twice'; END IF;
 SELECT * INTO b FROM astroday_worker_v3.budget WHERE scope='qa' AND day='2026-12-01';
 IF b.reserved_microusd<>0 OR b.spent_microusd<>450000 THEN RAISE EXCEPTION 'incorrect_accounting'; END IF;
 BEGIN
 PERFORM astroday_worker_v3.settle_run('synthetic_run_01',1);
 RAISE EXCEPTION 'expected_settlement_conflict';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM<>'settlement_conflict' THEN RAISE; END IF; END;
 IF (SELECT count(*) FROM astroday_worker_v3.runs WHERE budget_scope='qa')<>1 THEN RAISE EXCEPTION 'failed_run_not_rolled_back'; END IF;
 RAISE NOTICE 'ASTRODAY SQL reservation and settlement assertions passed';
END $$;
ROLLBACK;
