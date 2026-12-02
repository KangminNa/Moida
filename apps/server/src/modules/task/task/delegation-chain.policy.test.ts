import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { RuleViolation } from '../../platform';
import type { TaskRow } from '../task.tables';
import { DelegationPolicy } from './delegation.policy';
import { DelegationChain } from './delegation-chain.policy';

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

  test('맨 위 일은 5개 · 라운드 3, 위임받은 일은 3개 · 라운드 2, 깊이 3이면 0', () => {
    DelegationPolicy.assertLimits(task(0), 5, 0);
    assert.throws(() => DelegationPolicy.assertLimits(task(1), 4, 0), RuleViolation);
    DelegationPolicy.assertLimits(task(1), 3, 2);
    assert.throws(
      () => DelegationPolicy.assertLimits(task(1), 1, 5),
      RuleViolation,
      '작업 하나에 5개',
    );
    assert.equal(DelegationPolicy.roundsLeft(task(0)), 3);
    assert.equal(DelegationPolicy.roundsLeft(task(1)), 2);
    assert.equal(DelegationPolicy.roundsLeft(task(2, 2)), 0);
    assert.equal(DelegationPolicy.roundsLeft(task(DelegationPolicy.DEPTH_MAX)), 0);
  });

  test('검토 · 검증 일과 도구 목록을 정해 둔 일에서는 맡기지 않는다', () => {
    assert.equal(DelegationPolicy.mayDelegate(task(1, 0, { verifyOf: 't' })), false);
    assert.equal(DelegationPolicy.mayDelegate(task(0, 0, { chat: { review: true } })), false);
    assert.equal(DelegationPolicy.mayDelegate(task(1, 0, {}, 'community_review')), false);
    assert.equal(DelegationPolicy.mayDelegate(task(1)), true);
    assert.throws(
      () => DelegationPolicy.assertLimits(task(1, 0, { verifyOf: 't' }), 1, 0),
      RuleViolation,
    );
  });
});
