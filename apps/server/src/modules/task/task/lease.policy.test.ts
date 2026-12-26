import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { LeasePolicy } from './lease.policy';

describe('컴퓨터에 로그인된 AI (Codex 로그인 2026-12-26)', () => {
  test('정한 AI를 돌릴 수 있으면 그대로, 없으면 로그인된 것, 로그인도 없으면 null', () => {
    assert.equal(LeasePolicy.seat('claude', ['claude', 'codex'], ['claude', 'codex']), 'claude');
    assert.equal(LeasePolicy.seat('codex', ['claude', 'codex'], ['claude', 'codex']), 'codex');
    assert.equal(LeasePolicy.seat('claude', ['codex'], ['codex']), 'codex');
    assert.equal(
      LeasePolicy.seat('claude', ['codex'], []),
      null,
      '서버의 로그인으로는 바꾸지 않는다',
    );
    assert.equal(LeasePolicy.seat('claude', null, ['codex']), 'claude');
  });

  test('바뀌는 로그인은 로그인 하나에 한 번에 하나: 자기 로그인은 그 러너의 일만 본다', () => {
    const elsewhere = [{ tool: 'codex', mine: false }];
    const here = [
      { tool: 'codex', mine: true },
      { tool: 'claude', mine: true },
    ];
    const work = (running: typeof here, own: string[], usable: string[] = []) =>
      LeasePolicy.workTools(['claude', 'codex'], own, usable, LeasePolicy.busyOf(running, own));
    assert.deepEqual(work(elsewhere, ['codex']), ['codex']);
    assert.deepEqual(work(elsewhere, [], ['codex']), [], '서버의 로그인은 어디서 돌든 하나');
    assert.deepEqual(work(here, ['claude', 'codex']), ['claude'], 'Claude의 토큰은 바뀌지 않는다');
  });
});

describe('LeasePolicy.keyEngine (회원 대화의 일, 작업장 W3c)', () => {
  test('고른 엔진이 API 키로 돌면 그대로, 아니면 러너가 돌릴 수 있는 첫 API 키 엔진', () => {
    assert.equal(LeasePolicy.keyEngine('claude', [], ['claude'], null), 'claude');
    assert.equal(LeasePolicy.keyEngine('claude', [], ['codex'], null), 'codex');
    assert.equal(LeasePolicy.keyEngine('claude', [], ['codex'], ['claude']), null);
    assert.equal(LeasePolicy.keyEngine(null, [], ['codex'], ['codex']), 'codex');
  });

  test('러너가 자기 로그인을 쓰는 엔진은 API 키 엔진이 아니다', () => {
    assert.equal(LeasePolicy.keyEngine('claude', ['claude'], ['claude'], null), null);
    assert.equal(LeasePolicy.keyEngine('claude', ['claude'], ['claude', 'codex'], null), 'codex');
    assert.equal(LeasePolicy.keyEngine('claude', [], [], null), null);
  });
});
