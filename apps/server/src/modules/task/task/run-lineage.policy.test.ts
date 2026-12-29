import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { TaskRow, TaskRunNew, TaskRunRow } from '../task.tables';
import { RunLineage } from './run-lineage.policy';

// 세션 키 · 작업 세션 · CLI 세션 재개 판단 (기획서 결정 2026-11-17)

const NOW = new Date('2026-11-17T10:00:00Z');
const CHAT = '0190a1b2-0000-7000-8000-000000000001';
const _RUN = '0190a1b2-0000-7000-8000-000000000002';

function task(more: Partial<TaskRow> = {}): TaskRow {
  return {
    id: '0190a1b2-0000-7000-8000-0000000000aa',
    space_id: 's',
    agent_id: 'agent-1',
    kind: 'general',
    title: '산책 글',
    instruction: '',
    payload: {},
    result: null,
    target_kind: null,
    target_id: null,
    base_version: null,
    status: 'running',
    priority: 0,
    lease_until: new Date(NOW.getTime() + 60_000),
    leased_by: 'runner-1',
    owner_id: null,
    attempts: 1,
    wait_until: null,
    request_id: 'req-1',
    version: 1,
    created_at: NOW,
    finished_at: null,
    parent_id: null,
    runs_on: null,
    depth: 0,
    wait_reason: null,
    rounds: 0,
    deleted_at: null,
    ...more,
  };
}

function run(more: Partial<TaskRunRow> = {}): TaskRunRow {
  return {
    id: 'run-1',
    space_id: 's',
    task_id: 't',
    seq: 1,
    runner_id: 'runner-1',
    agent_id: 'agent-1',
    agent_revision: 3,
    skill: null,
    skill_source: null,
    skill_revision: null,
    skill_hash: null,
    runner_build: null,
    cli_version: null,
    model: null,
    started_at: NOW,
    prompt_source: null,
    prompt_revision: null,
    prompt_hash: null,
    lineage: 'task:t',
    cli_session: 'cli-1',
    resumed: false,
    work_from: null,
    work_to: null,
    hears: false,
    ...more,
  };
}

describe('RunLineage', () => {
  test('세션 키: 대화의 일은 대화 · 에이전트마다, 목표 실행은 실행마다, 나머지는 작업마다', () => {
    const turn = task({ payload: { chat: { chatId: CHAT, turn: 2 } } });
    assert.equal(RunLineage.of(turn), `chat:${CHAT}:agent-1`);
    const review = task({
      agent_id: 'reviewer',
      payload: { chat: { chatId: CHAT, review: true } },
    });
    assert.equal(RunLineage.of(review), `chat:${CHAT}:reviewer`, '검토자는 따로');
    const sub = task({ parent_id: 'p', request_id: 'delegate:p:x' });
    assert.equal(RunLineage.of(sub), `task:${sub.id}`, '하위 작업은 그 작업마다');
  });

  test('기록하지 않는 일: 에이전트 없는 일', () => {
    for (const kind of ['ai_test', 'ai_signin', 'tool_check'])
      assert.equal(RunLineage.of(task({ kind, agent_id: null })), null, kind);
  });

  test('세션 파일을 남기는 일: 브라우저 · 샌드박스 일은 아니다', () => {
    assert.equal(RunLineage.keeps('general'), true);
    for (const kind of ['browse', 'code']) assert.equal(RunLineage.keeps(kind), false, kind);
  });

  test('재개 후보: 같은 러너 · 같은 에이전트 · 같은 설정 판이고 CLI 세션 id가 있을 때만', () => {
    const now = run({ id: 'run-2', seq: 2, cli_session: null }) as TaskRunNew;
    assert.equal(RunLineage.resumeOf(now, run(), true), 'cli-1');
    assert.equal(RunLineage.resumeOf(now, run(), false), null, '세션 파일을 남기지 않는 일');
    assert.equal(RunLineage.resumeOf(now, null, true), null, '앞 실행이 없다');
    assert.equal(RunLineage.resumeOf(now, run({ cli_session: null }), true), null);
    assert.equal(RunLineage.resumeOf(now, run({ runner_id: 'runner-2' }), true), null, '다른 러너');
    assert.equal(RunLineage.resumeOf(now, run({ agent_revision: 4 }), true), null, '설정이 바뀜');
    assert.equal(RunLineage.resumeOf(now, run({ agent_id: 'agent-2' }), true), null);
  });
});
