import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { OriginGroups } from './origin-groups';
import { OriginRule } from './origin-rule';

// 막힌 출처 묶기 (2026-11-30, 네이버 지도 예약에서 map.naver.com · s.pstatic.net · ssl.pstatic.net이 막혀 멈췄다)

describe('등록 도메인 (OriginRule.registrable · sameDomain)', () => {
  test('보통 도메인은 끝 두 칸, 나라 공개 접미사는 세 칸, 공용 호스팅은 묶지 않는다', () => {
    assert.deepEqual(OriginRule.registrable('map.naver.com'), { domain: 'naver.com', wild: true });
    assert.deepEqual(OriginRule.registrable('ssl.pstatic.net'), {
      domain: 'pstatic.net',
      wild: true,
    });
    assert.deepEqual(OriginRule.registrable('www.shop.co.kr'), {
      domain: 'shop.co.kr',
      wild: true,
    });
    assert.deepEqual(OriginRule.registrable('me.github.io'), {
      domain: 'me.github.io',
      wild: false,
    });
    assert.deepEqual(OriginRule.registrable('a.b.storage.googleapis.com').wild, false);
    assert.deepEqual(OriginRule.registrable('localhost'), { domain: 'localhost', wild: false });
    assert.deepEqual(OriginRule.registrable('10.0.0.1'), { domain: '10.0.0.1', wild: false });
    assert.equal(OriginRule.sameDomain(['http://10.0.0.1'], 'http://192.168.0.1/x'), false);
  });

  test('같은 회사의 다른 하위 도메인은 같은 등록 도메인 (출처 · 와일드카드 줄 모두)', () => {
    const site = ['https://blog.naver.com', 'https://*.pstatic.net'];
    assert.equal(OriginRule.sameDomain(site, 'https://map.naver.com/p/x'), true);
    assert.equal(OriginRule.sameDomain(site, 'https://cdn.pstatic.net'), true);
    assert.equal(OriginRule.sameDomain(site, 'https://evil.example/x'), false);
    assert.equal(OriginRule.sameDomain(site, 'https://naver.com.evil.example'), false);
    assert.equal(OriginRule.sameDomain(['https://me.github.io'], 'https://you.github.io'), false);
  });
});

describe('막힌 출처 묶기 (OriginGroups.suggest)', () => {
  test('네이버: 같은 회사(사이트에 이미 있는 도메인) · 둘 이상 막힌 도메인은 와일드카드 한 줄로', () => {
    const asks = OriginGroups.suggest(
      [
        'https://map.naver.com',
        'https://s.pstatic.net',
        'https://ssl.pstatic.net',
        'https://booking.naver.com',
      ],
      ['https://blog.naver.com', 'https://nid.naver.com'],
    );
    assert.deepEqual(asks, [
      { line: 'https://*.naver.com', seen: ['https://map.naver.com', 'https://booking.naver.com'] },
      { line: 'https://*.pstatic.net', seen: ['https://s.pstatic.net', 'https://ssl.pstatic.net'] },
    ]);
  });

  test('새 도메인 하나 · 도메인 자신 · http · 포트 · 공용 호스팅은 묶지 않고 그 출처만', () => {
    const asks = OriginGroups.suggest(
      [
        'https://static.cdn.example',
        'https://naver.com',
        'http://img.naver.com',
        'https://img.naver.com:8443',
        'https://me.github.io',
        'https://you.github.io',
      ],
      ['https://blog.naver.com'],
    );
    assert.deepEqual(
      asks.map((a) => a.line),
      [
        'https://static.cdn.example',
        'https://naver.com',
        'http://img.naver.com',
        'https://img.naver.com:8443',
        'https://me.github.io',
        'https://you.github.io',
      ],
    );
  });

  test('이미 허용한 출처(와일드카드가 덮는 것 포함)는 빼고, 같은 출처는 한 번만', () => {
    const asks = OriginGroups.suggest(
      ['https://a.pstatic.net', 'https://a.pstatic.net', 'https://x.example'],
      ['https://*.pstatic.net'],
    );
    assert.deepEqual(asks, [{ line: 'https://x.example', seen: ['https://x.example'] }]);
    assert.deepEqual(
      OriginGroups.suggest(['https://a.pstatic.net'], ['https://*.pstatic.net']),
      [],
    );
  });
});
