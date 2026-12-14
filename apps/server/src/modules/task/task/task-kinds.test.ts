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
const NARROW = ['room_review', 'room_retro', 'code_review', 'web_find', 'self_fix'];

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
    assert.deepEqual(sorted(Task.AGENTLESS), sorted(['ai_test', 'ai_signin', 'tool_check']));
    assert.deepEqual(sorted(Task.SANDBOXED), ['code', 'make']);
    assert.deepEqual(
      sorted(Task.DELEGABLE),
      sorted(['general', 'code', 'make', 'browse', 'outside']),
    );
    assert.deepEqual(Task.SCOPES, {
      browse: ['browse'],
      code: ['code'],
      make: ['make'],
    });
    assert.deepEqual(TaskKinds.SKILLS, {
      general: 'moida-work',
      browse: 'moida-browse',
      code: 'moida-code',
      make: 'moida-make',
      room_review: 'moida-room-review',
      code_review: 'moida-code-review',
      room_retro: 'moida-room-retro',
      web_find: 'moida-find',
      self_fix: 'moida-self-fix',
    });
  });

  test('도구를 좁힌 종류는 작업장 검토 · 회고 · PR 검토 · 찾기 · Moida 고치기다 (작업장 W3e-2 · W4a · K3b-2 · 2026-12-12. 신고 검토 · 검색의 일은 없앴다)', () => {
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
    // PR 검토 (K3b-2): code-github의 읽기 · 판정 도구만
    assert.deepEqual(
      TaskKinds.toolsOf('code_review'),
      new Set(['code_pr_read', 'code_pr_verdict']),
    );
    assert.deepEqual(
      TaskKinds.toolsOf('room_retro'),
      new Set(['room', 'room_template', 'template_propose']),
    );
    // 찾기 (2026-12-12): 서버 브라우저 읽기 · 주소 읽기 · 결과 내기만
    assert.deepEqual(
      TaskKinds.toolsOf('web_find'),
      new Set(['browser_read', 'browser_read_result', 'web_find_result', 'read_url']),
    );
    // Moida 고치기 (2026-12-12): 오류 읽기 · 적기와 저장소 읽기 · 코드 작업 열기만
    assert.deepEqual(
      TaskKinds.toolsOf('self_fix'),
      new Set([
        'error_marks',
        'error_mark_settle',
        'code_repos',
        'code_ask_task',
        'code_task_start',
        'repo_tree',
        'repo_read',
        'repo_search',
      ]),
    );
    for (const kind of TaskKinds.NAMES.filter((k) => !NARROW.includes(k)))
      assert.equal(TaskKinds.toolsOf(kind), null, kind);
    for (const kind of TaskKinds.NAMES) assert.equal(TaskKinds.settingsOf(kind), null, kind);
  });

  test('담당을 비운 검토 · 회고 · 찾기 · 고치기는 Moda가 맡고, API 키로만 도는 종류는 없다 (2026-12-14 Moda 하나)', () => {
    const lead = ['room_review', 'code_review', 'room_retro', 'web_find', 'self_fix'];
    for (const kind of TaskKinds.NAMES) {
      assert.equal(TaskKinds.forLead(kind), lead.includes(kind), kind);
      assert.equal(TaskKinds.apiKeyOnly(kind), false, kind);
    }
    assert.deepEqual(TaskKinds.readsOf('room_review', { reviewId: 'v1' }), ['v1']);
    assert.deepEqual(TaskKinds.readsOf('code_review', { reviewId: 'r1' }), ['r1']);
    assert.deepEqual(TaskKinds.readsOf('web_find', { webFindId: 'f1' }), ['f1']);
  });

  test('나눠 띄운 Moda(깊이 1 이상)와 도구를 좁힌 일은 lead 단락을 받지 않는다', () => {
    const lead = {
      id: 'a',
      name: 'Moda',
      role: '',
      tool: 'claude' as const,
      model: '',
      effort: '' as const,
      bound: false,
      lead: true,
    };
    assert.equal(TaskKinds.jobAgent('general', 0, lead)?.lead, true);
    assert.equal(TaskKinds.jobAgent('general', 1, lead)?.lead, false);
    assert.equal(TaskKinds.jobAgent('room_review', 0, lead)?.lead, false);
  });
});
