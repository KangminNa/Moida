-- migrate:up
-- R7 러너 정리 (2026-12-16): 에이전트를 러너에 묶는 칸을 지운다. 묶을 내 컴퓨터 러너는 R4에서 없앴다.
-- 러너는 서버 안(서버 러너 · 코드 칸)에만 있고, 사람 컴퓨터는 허브(H1)가 맡는다
DROP INDEX task.agents_runner_idx;
ALTER TABLE task.agents DROP CONSTRAINT agents_runner_id_fkey;
ALTER TABLE task.agents DROP COLUMN runner_id;

-- migrate:down
ALTER TABLE task.agents ADD COLUMN runner_id uuid;
ALTER TABLE task.agents ADD CONSTRAINT agents_runner_id_fkey FOREIGN KEY (runner_id) REFERENCES task.runners(id);
CREATE INDEX agents_runner_idx ON task.agents USING btree (runner_id) WHERE (runner_id IS NOT NULL);
