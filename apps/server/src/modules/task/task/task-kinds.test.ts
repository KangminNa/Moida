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

  test('지금 목록 (2026-12-16 새 방향: 작업장 · 만들기 · 바깥 에이전트 · PR 검토 · 찾기 · 고치기 종류를 지웠다)', () => {
    assert.deepEqual(sorted(Task.AGENTLESS), sorted(['ai_test', 'ai_signin', 'tool_check']));
    assert.deepEqual(sorted(Task.SANDBOXED), ['code']);
    assert.deepEqual(sorted(Task.DELEGABLE), sorted(['general', 'code', 'browse']));
    assert.deepEqual(Task.SCOPES, { browse: ['browse'], code: ['code'] });
    assert.deepEqual(TaskKinds.SKILLS, {
      general: 'moida-work',
      browse: 'moida-browse',
      code: 'moida-code',
    });
  });

  test('목록에 없는 종류는 받지 않는다 (지운 make처럼: 받아 두면 아무 러너도 맡지 않는다)', () => {
    assert.doesNotThrow(() => TaskKinds.assertKnown([...TaskKinds.NAMES]));
    assert.throws(() => TaskKinds.assertKnown(['general', 'make']), /없는 일 종류예요: make/);
  });

  test('도구를 좁힌 종류 · 설정 · Moda 전용 · API 키 전용 종류는 없다', () => {
    for (const kind of TaskKinds.NAMES) {
      assert.equal(TaskKinds.toolsOf(kind), null, kind);
      assert.equal(TaskKinds.settingsOf(kind), null, kind);
      assert.equal(TaskKinds.forLead(kind), false, kind);
      assert.equal(TaskKinds.apiKeyOnly(kind), false, kind);
    }
  });

  test('나눠 띄운 Moda(깊이 1 이상)는 lead 단락을 받지 않는다', () => {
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
  });
});
