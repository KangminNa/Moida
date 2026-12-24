-- migrate:up
-- 이어 고치기가 자동으로 올리는 것을 그 회차의 커밋으로 좁힌다 (2026-12-24, docs/허브.md 5w).
-- 러너가 실행마다 작업 폴더의 커밋을 시작할 때(work_from)와 AI가 끝났을 때(work_to) 적고,
-- 서버가 회차의 처음(start_sha)과 끝(to_sha)을 앱에 부탁할 때 싣는다. 앱은 to_sha까지만 올린다
ALTER TABLE task.task_runs
  ADD COLUMN work_from text CHECK (work_from ~ '^[0-9a-f]{40,64}$'),
  ADD COLUMN work_to text CHECK (work_to ~ '^[0-9a-f]{40,64}$');

ALTER TABLE hub.pushes
  ADD COLUMN start_sha text CHECK (start_sha ~ '^[0-9a-f]{40,64}$'),
  ADD COLUMN to_sha text CHECK (to_sha ~ '^[0-9a-f]{40,64}$');

CREATE OR REPLACE FUNCTION task.task_runs_model_once() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF (OLD.model IS NOT NULL AND NEW.model IS DISTINCT FROM OLD.model)
    OR (OLD.cli_session IS NOT NULL AND NEW.cli_session IS DISTINCT FROM OLD.cli_session)
    OR (OLD.resumed IS NOT NULL AND NEW.resumed IS DISTINCT FROM OLD.resumed)
    OR (OLD.work_from IS NOT NULL AND NEW.work_from IS DISTINCT FROM OLD.work_from)
    OR (OLD.work_to IS NOT NULL AND NEW.work_to IS DISTINCT FROM OLD.work_to)
    OR (to_jsonb(NEW) - 'model' - 'cli_session' - 'resumed' - 'work_from' - 'work_to')
      IS DISTINCT FROM (to_jsonb(OLD) - 'model' - 'cli_session' - 'resumed' - 'work_from' - 'work_to') THEN
    RAISE EXCEPTION 'task.task_runs: 실행 기록은 비어 있는 model · cli_session · resumed · work_from · work_to를 한 번 채우는 것 말고는 바꿀 수 없어요';
  END IF;
  RETURN NEW;
END $$;

-- migrate:down
CREATE OR REPLACE FUNCTION task.task_runs_model_once() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF (OLD.model IS NOT NULL AND NEW.model IS DISTINCT FROM OLD.model)
    OR (OLD.cli_session IS NOT NULL AND NEW.cli_session IS DISTINCT FROM OLD.cli_session)
    OR (OLD.resumed IS NOT NULL AND NEW.resumed IS DISTINCT FROM OLD.resumed)
    OR (to_jsonb(NEW) - 'model' - 'cli_session' - 'resumed')
      IS DISTINCT FROM (to_jsonb(OLD) - 'model' - 'cli_session' - 'resumed') THEN
    RAISE EXCEPTION 'task.task_runs: 실행 기록은 비어 있는 model · cli_session · resumed를 한 번 채우는 것 말고는 바꿀 수 없어요';
  END IF;
  RETURN NEW;
END $$;
ALTER TABLE hub.pushes DROP COLUMN to_sha, DROP COLUMN start_sha;
ALTER TABLE task.task_runs DROP COLUMN work_to, DROP COLUMN work_from;
