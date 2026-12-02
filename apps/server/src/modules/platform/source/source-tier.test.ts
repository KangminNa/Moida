import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { SourceTier } from './source-tier';

// 출처 등급 (Moida 2 찾기): 도메인만 보고 위에서부터 처음 맞는 등급
describe('SourceTier', () => {
  test('공식 · 원문 · 언론 · 커뮤니티 · 모름', () => {
    assert.equal(SourceTier.of('https://www.mois.go.kr/a'), 'official');
    assert.equal(SourceTier.of('https://docs.python.org/3/'), 'official');
    assert.equal(SourceTier.of('https://github.com/a/b'), 'primary');
    assert.equal(SourceTier.of('https://www.yna.co.kr/view/1'), 'press');
    assert.equal(SourceTier.of('https://someone.tistory.com/1'), 'community');
    assert.equal(SourceTier.of('https://blog.naver.com/x'), 'community');
    assert.equal(SourceTier.of('https://example.net/'), 'unknown');
    assert.equal(SourceTier.of('주소 아님'), 'unknown');
  });

  test('믿을 만한 등급 · 호스트 · 도메인 아래', () => {
    assert.deepEqual(
      SourceTier.ORDER.map((t) => SourceTier.strong(t)),
      [true, true, true, false, false],
    );
    assert.equal(SourceTier.hostOf('https://WWW.Example.com/a'), 'example.com');
    assert.equal(SourceTier.under('docs.example.com', 'example.com'), true);
    assert.equal(SourceTier.under('badexample.com', 'example.com'), false);
  });
});
