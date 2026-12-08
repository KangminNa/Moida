import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { RuleViolation } from '../../platform';
import type { TaskRow } from '../task.tables';
import { DelegationPolicy } from './delegation.policy';
import { DelegationChain } from './delegation-chain.policy';
import { SubtaskOrder } from './subtask-order.input';

// 위임 사슬 · 위임받은 일의 한도 (2026-11-28 에이전트도 맡김). DB 없이 돈다.

type ChainRow = Pick<TaskRow, 'agent_id' | 'instruction' | 'payload' | 'depth'>;
const row = (
  agent: string,
  instruction: string,
  depth: number,
  payload: object = {},
): ChainRow => ({
  agent_id: agent,
  instruction,
  depth,
  payload,
});

describe('위임 사슬 (DelegationChain)', () => {
  test('하위 작업의 사슬은 위 작업들의 담당 · 지시에 위 작업 자신을 더한 것', () => {
    const top = row('lead', '큰 일을 나눠 해 주세요', 0);
    const a = row('a', '시장  조사를\n해 주세요', 1, { chain: DelegationChain.next(top) });
    assert.deepEqual(DelegationChain.next(a), [
      { agent: 'lead', ask: '큰 일을 나눠 해 주세요' },
      { agent: 'a', ask: '시장 조사를 해 주세요' },
    ]);
  });

  test('위에서 같은 지시로 받은 에이전트에게 되돌려 맡기면 거절, 다른 지시면 된다', () => {
    const top = row('lead', '큰 일', 0);
    const a = row('a', '시장 조사', 1, { chain: DelegationChain.next(top) });
    const b = row('b', '가격만 모으기', 2, { chain: DelegationChain.next(a) });
    assert.throws(() => DelegationChain.assertNew(b, 'a', '시장 조사'), RuleViolation);
    DelegationChain.assertNew(b, 'a', '첫 회사 주소만');
  });

  test('위임받은 일은 받은 지시를 통째로 넘기지 못한다. 맨 위 일은 된다', () => {
    const top = row('lead', '보고서를 써 주세요', 0);
    DelegationChain.assertNew(top, 'writer', '보고서를 써 주세요');
    const a = row('a', '보고서를 써 주세요', 1, { chain: DelegationChain.next(top) });
    assert.throws(() => DelegationChain.assertNew(a, 'b', ' 보고서를  써 주세요 '), RuleViolation);
  });

  test('모양이 틀린 사슬은 없는 것으로 본다', () => {
    const odd = row('a', '일', 1, { chain: [{ agent: 1 }, 'x', null] });
    assert.deepEqual(DelegationChain.next(odd), [{ agent: 'a', ask: '일' }]);
  });
});

describe('위임받은 일의 한도 (DelegationPolicy)', () => {
  const task = (depth: number, rounds = 0, payload: object = {}, kind = 'general') =>
    ({ kind, depth, rounds, payload }) as Pick<TaskRow, 'kind' | 'depth' | 'rounds' | 'payload'>;

  test('맨 위 일은 5개 · 라운드 3, 위임받은 코드 일은 3개 · 라운드 2, 깊이 2면 0', () => {
    DelegationPolicy.assertLimits(task(0), 5, 0);
    const code = (rounds = 0) => task(1, rounds, {}, 'code');
    assert.throws(() => DelegationPolicy.assertLimits(code(), 4, 0), RuleViolation);
    DelegationPolicy.assertLimits(code(), 3, 2);
    assert.throws(
      () => DelegationPolicy.assertLimits(code(), 1, 5),
      RuleViolation,
      '작업 하나에 5개',
    );
    assert.equal(DelegationPolicy.roundsLeft(task(0)), 3);
    assert.equal(DelegationPolicy.roundsLeft(code()), 2);
    assert.equal(DelegationPolicy.roundsLeft(code(2)), 0);
    assert.equal(DelegationPolicy.roundsLeft(task(DelegationPolicy.DEPTH_MAX, 0, {}, 'code')), 0);
  });

  test('위임은 Moda → 역할 에이전트 한 층: 맡은 일은 다시 맡기지 않고, 코드 일만 경로를 나눠 한 번 더 (2026-12-08)', () => {
    assert.equal(DelegationPolicy.mayDelegate(task(1)), false);
    assert.equal(DelegationPolicy.mayDelegate(task(1, 0, {}, 'code')), true);
    assert.equal(DelegationPolicy.roundsLeft(task(1)), 0);
    assert.throws(() => DelegationPolicy.assertLimits(task(1), 1, 0), RuleViolation);
  });

  test('검토 · 검증 일과 도구 목록을 정해 둔 일에서는 맡기지 않는다', () => {
    assert.equal(DelegationPolicy.mayDelegate(task(1, 0, { verifyOf: 't' })), false);
    assert.equal(DelegationPolicy.mayDelegate(task(0, 0, { chat: { review: true } })), false);
    assert.equal(DelegationPolicy.mayDelegate(task(1, 0, {}, 'room_retro')), false);
    assert.equal(DelegationPolicy.mayDelegate(task(0)), true);
    assert.throws(
      () => DelegationPolicy.assertLimits(task(0, 0, { verifyOf: 't' }), 1, 0),
      RuleViolation,
    );
  });
});

describe('설계 먼저 (DelegationPolicy.designed, 2026-12-08)', () => {
  const order = (raw: Record<string, unknown>) =>
    SubtaskOrder.saved({ request_id: 'r1', title: '일', instruction: '한다', ...raw });
  const plan = {
    plan: {
      why: '요청',
      steps: ['조사'],
      design: [{ role: null, what: '조사', why: '근거', goal: ['출처 3개'] }],
      criteria: ['보고서'],
      mustNot: [],
    },
  };

  test('맨 위 일은 설계 없이 맡기지 못하고, 하위 작업마다 단계 번호를 적는다', () => {
    assert.throws(
      () => DelegationPolicy.designed({ depth: 0, payload: {} }, [order({})]),
      RuleViolation,
    );
    assert.throws(
      () => DelegationPolicy.designed({ depth: 0, payload: plan }, [order({ step: 2 })]),
      RuleViolation,
    );
    assert.throws(
      () => DelegationPolicy.designed({ depth: 0, payload: plan }, [order({})]),
      RuleViolation,
    );
  });

  test('단계의 목표가 비운 완료 조건이 되고, 코드 아닌 일은 단계 검토를 받는다', () => {
    const [general] = DelegationPolicy.designed({ depth: 0, payload: plan }, [order({ step: 1 })]);
    assert.deepEqual(general?.brief?.doneWhen, ['출처 3개']);
    assert.equal(general?.verify, true);
    const [own] = DelegationPolicy.designed({ depth: 0, payload: plan }, [
      order({ step: 1, done_when: ['직접 정함'], verify: false }),
    ]);
    assert.deepEqual([own?.brief?.doneWhen, own?.verify], [['직접 정함'], false]);
    const [below] = DelegationPolicy.designed({ depth: 1, payload: {} }, [order({})]);
    assert.equal(below?.step, null, '아래 일(코드 나누기)은 그대로');
  });
});
