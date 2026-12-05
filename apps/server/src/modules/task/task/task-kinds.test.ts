import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, test } from 'node:test';
import { AGENT_SCOPE } from '../task.tables';
import { Task } from './task';
import { TaskKinds } from './task-kinds';

// 작업 종류 한 파일 (task-kinds.json, 리팩토링 R3a): 목록이 가리키는 권한 · 스킬이 실제로 있고,
// 옮기기 전 손으로 쓴 목록과 같은 값이다 (순서는 보지 않는다).

const ROOT = resolve(__dirname, '../../../../../..');
const sorted = (list: readonly string[]) => [...list].sort();
const NARROW = ['search_write', 'search_judge', 'search_tune', 'search_collect', 'room_review'];

describe('작업 종류 목록', () => {
  test('필요한 권한은 에이전트가 가질 수 있는 권한이다 (agents.scopes의 값 목록)', () => {
    for (const [kind, scopes] of Object.entries(TaskKinds.SCOPES))
      for (const scope of scopes)
        assert.ok((AGENT_SCOPE as readonly string[]).includes(scope), `${kind}: ${scope}`);
  });

  test('스킬은 skills/<이름>/SKILL.md가 있다', () => {
    for (const [kind, skill] of Object.entries(TaskKinds.SKILLS))
      assert.ok(existsSync(resolve(ROOT, 'skills', skill, 'SKILL.md')), `${kind}: ${skill}`);
  });

  test('옮기기 전과 같은 목록', () => {
    assert.deepEqual(
      sorted(Task.AGENTLESS),
      sorted(['ai_test', 'ai_signin', 'session_note', 'tool_check']),
    );
    assert.deepEqual(sorted(Task.SANDBOXED), ['code', 'make']);
    assert.deepEqual(
      sorted(Task.DELEGABLE),
      sorted(['general', 'tidy_session', 'code', 'make', 'browse']),
    );
    assert.deepEqual(Task.SCOPES, {
      tidy_session: ['tidy', 'read_all'],
      browse: ['browse'],
      code: ['code'],
      make: ['make'],
    });
    assert.deepEqual(TaskKinds.SKILLS, {
      general: 'moida-work',
      draft_post: 'moida-write',
      tidy_session: 'moida-tidy',
      browse: 'moida-browse',
      code: 'moida-code',
      make: 'moida-make',
      search_write: 'moida-newsletter',
      search_judge: 'moida-search-judge',
      search_tune: 'moida-search-tune',
      search_collect: 'moida-search-collect',
      room_review: 'moida-room-review',
    });
  });

  test('쉬는 종류(draft_post, 작업장 W4까지)는 맡기기 · 만들기에서 kind_closed', () => {
    assert.ok(!TaskKinds.DELEGABLE.includes('draft_post'));
    assert.throws(
      () => TaskKinds.assertReady(['draft_post'], []),
      (error: Error & { reason?: string }) => /W4/.test(error.message),
    );
    TaskKinds.assertReady(['general'], []);
  });

  test('도구를 좁힌 종류는 검색의 일 · 작업장 검토다 (Moida 3 S3 · S4, 작업장 W3e-2. 신고 검토는 2026-12-05 S9에 없앴다)', () => {
    assert.deepEqual(
      TaskKinds.toolsOf('room_review'),
      new Set([
        'room',
        'room_put',
        'room_comment',
        'room_review_done',
        'room_design',
        'room_design_api',
        'room_design_shot',
        'room_design_code',
        'room_design_comment',
      ]),
    );
    assert.deepEqual(
      TaskKinds.toolsOf('search_write'),
      new Set(['search_population', 'save_article']),
    );
    assert.deepEqual(
      TaskKinds.toolsOf('search_judge'),
      new Set(['search_judge_batch', 'save_judgments']),
    );
    assert.deepEqual(
      TaskKinds.toolsOf('search_tune'),
      new Set(['search_tune_batch', 'propose_search_trial', 'propose_golden']),
    );
    assert.deepEqual(
      TaskKinds.toolsOf('search_collect'),
      new Set(['search_collect_brief', 'read_url', 'save_card', 'finish_collect']),
    );
    for (const kind of TaskKinds.NAMES.filter((k) => !NARROW.includes(k)))
      assert.equal(TaskKinds.toolsOf(kind), null, kind);
    for (const kind of TaskKinds.NAMES) assert.equal(TaskKinds.settingsOf(kind), null, kind);
  });

  test('검색의 세 일은 대표가 맡고 그 일만 읽으며, API 키로만 도는 종류는 없다 (Moida 3 S3 · S4)', () => {
    assert.deepEqual(TaskKinds.readsOf('search_write', { writeId: 'w1' }), ['w1']);
    assert.deepEqual(TaskKinds.readsOf('search_write', { writeId: 3 }), []);
    assert.deepEqual(TaskKinds.readsOf('search_judge', { runId: 'r1' }), ['r1']);
    assert.deepEqual(TaskKinds.readsOf('search_tune', { runId: 'r2' }), ['r2']);
    assert.deepEqual(TaskKinds.readsOf('search_collect', { collectId: 'c1' }), ['c1']);
    for (const kind of TaskKinds.NAMES) {
      assert.equal(TaskKinds.forLead(kind), kind.startsWith('search_'), kind);
      assert.equal(TaskKinds.apiKeyOnly(kind), false, kind);
    }
  });

  test('작업장 검토는 검토자 역할 에이전트가 맡고 그 검토만 읽는다 (작업장 W3e-2)', () => {
    assert.equal(TaskKinds.roleOf('room_review'), 'reviewer');
    assert.deepEqual(TaskKinds.readsOf('room_review', { reviewId: 'v1' }), ['v1']);
    for (const kind of TaskKinds.NAMES.filter((k) => k !== 'room_review'))
      assert.equal(TaskKinds.roleOf(kind), null, kind);
  });
});
