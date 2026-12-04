import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { ConfigTrialRow } from '../task.tables';
import { ConfigTrial } from './config-trial';
import { ConfigTrials } from './config-trial.policy';

// 도구 설명 견주기 (docs/운영.md 13.6 P7 마무리): 후보 모양, 에이전트 없는 종류, 시범 몫 표시

/** 끝 네 자리 0000 → 시범 몫(SkillPilot.SHARE 안), 0063(=99) → 몫 밖 */
const IN_PILOT = '00000000-0000-7000-8000-000000000000';
const OUT_PILOT = '00000000-0000-7000-8000-000000000063';

const trial = (over: Partial<ConfigTrialRow>): ConfigTrialRow =>
  ({
    id: '11111111-1111-7111-8111-111111111111',
    kind: 'tool_text',
    agent_id: null,
    candidate: 'delegate_task@3',
    ...over,
  }) as ConfigTrialRow;

describe('ConfigTrials 도구 설명', () => {
  test('후보는 "<도구>@<버전>"만 읽는다', () => {
    assert.deepEqual(ConfigTrials.toolText('delegate_task@3'), {
      tool: 'delegate_task',
      revision: 3,
    });
    for (const bad of ['delegate_task', 'delegate_task@0', 'Delegate@1', '@1', 'a@1@2', 'a@x'])
      assert.equal(ConfigTrials.toolText(bad), null, bad);
  });

  test('지시문 틀 · 도구 설명만 에이전트 없이 건다', () => {
    assert.ok(ConfigTrials.agentless('prompt'));
    assert.ok(ConfigTrials.agentless('tool_text'));
    for (const kind of ['engine', 'model', 'connector'] as const)
      assert.equal(ConfigTrials.agentless(kind), false);
  });

  test('시범 몫의 일이면 어느 에이전트든 표시를 단다 (몫 밖 · 골든 일은 그대로)', () => {
    const agent = { id: 'a', externalTools: [] };
    const marked = ConfigTrials.withPilot({}, IN_PILOT, agent, [trial({})]);
    assert.deepEqual(ConfigTrials.markOf(marked), {
      id: trial({}).id,
      arm: ConfigTrials.PILOT,
      kind: 'tool_text',
      candidate: 'delegate_task@3',
    });
    assert.equal(marked.runtime, undefined, '도구 설명은 runtime을 바꾸지 않는다');
    assert.equal(
      ConfigTrials.markOf(ConfigTrials.withPilot({}, OUT_PILOT, agent, [trial({})])),
      null,
    );
    const golden = { golden: { id: 'g', batch: 'b', k: 1 } };
    assert.equal(
      ConfigTrials.markOf(ConfigTrials.withPilot(golden, IN_PILOT, agent, [trial({})])),
      null,
    );
  });
});

describe('ConfigTrial.propose 도구 설명', () => {
  const now = new Date('2026-12-04T00:00:00Z');
  const fields = (over: Record<string, unknown>) => ({
    kind: 'tool_text',
    agentId: null,
    candidate: 'delegate_task@2',
    reason: '',
    costMargin: null,
    ...over,
  });

  test('에이전트 없이 "<도구>@<버전>"이면 연다', () => {
    const t = ConfigTrial.propose('s', fields({}), 'owner', null, now);
    assert.equal(t.kind, 'tool_text');
    assert.equal(t.agentId, null);
  });

  test('에이전트를 붙이거나 모양이 틀리면 막는다', () => {
    assert.throws(() => ConfigTrial.propose('s', fields({ agentId: 'a' }), 'owner', null, now));
    assert.throws(() =>
      ConfigTrial.propose('s', fields({ candidate: 'delegate_task' }), 'owner', null, now),
    );
  });
});
