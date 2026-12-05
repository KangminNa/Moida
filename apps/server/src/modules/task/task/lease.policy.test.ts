import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { LeasePolicy } from './lease.policy';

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
