import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { ClaimCheck } from './claim-check.policy';
import type { ClaimTaskRow } from './source.repository';

// 결과의 출처 검사 (Moida 2 찾기 F3): 답 끝의 "출처:" 단락을 읽고, 이 일에서 읽은 주소인지 · 기간 · 핵심 주장의 출처를 본다
const TEXT = `결론: A가 우승했다.

출처:
- 2026 랄프톤 우승은 A팀 — https://www.yna.co.kr/view/1 (2026-11-30)
- 심사 기준 — https://Docs.example.org/rules/, https://b.example.net/x#top
* 소감 https://someone.tistory.com/9

그 밖의 글`;

const task = (more: Partial<ClaimTaskRow> = {}): ClaimTaskRow => ({
  kind: 'general',
  fresh_days: null,
  judging: false,
  preset: null,
  ...more,
});
const now = new Date('2026-12-02T00:00:00Z');
const page = (url: string, tier = 'unknown', asked: string | null = null) => ({ url, asked, tier });

describe('ClaimCheck', () => {
  test('출처 단락: 한 줄에 주장 하나, 주소 여럿 · 날짜, 빈 줄 뒤 글은 읽지 않는다', () => {
    const claims = ClaimCheck.parse(TEXT);
    assert.deepEqual(
      claims.map((c) => [c.text, c.urls.length, c.date]),
      [
        ['2026 랄프톤 우승은 A팀', 1, '2026-11-30'],
        ['심사 기준', 2, null],
        ['소감', 1, null],
      ],
    );
    assert.deepEqual(ClaimCheck.parse('출처 없는 답'), []);
  });

  test('읽은 주소면 통과 (www · 대소문자 · 끝의 / · # 무시, 리다이렉트 전 주소도)', () => {
    const pages = [
      page('https://yna.co.kr/view/1', 'press'),
      page('https://docs.example.org/rules', 'official'),
      page('https://b.example.net/x'),
      page('https://someone.tistory.com/9/', 'community', 'https://someone.tistory.com/9'),
    ];
    const check = ClaimCheck.judge(ClaimCheck.parse(TEXT), pages, task(), now);
    assert.deepEqual([check?.name, check?.ok], ['출처', true]);
    assert.match(String(check?.how), /주장 3개/);
  });

  test('읽지 않은 주소 · 출처 없음 · 오래된 날짜 · 숫자가 든 주장의 약한 출처 하나는 떨어진다', () => {
    const claims = [
      { text: '안 읽음', urls: ['https://x.example.com/'], date: null },
      { text: '출처 없음', urls: [], date: null },
      { text: '옛날 일', urls: ['https://docs.example.org/rules'], date: '2025-01-01' },
      { text: '우승 상금 1000만원', urls: ['https://someone.tistory.com/9'], date: null },
    ];
    const pages = [
      page('https://docs.example.org/rules', 'official'),
      page('https://someone.tistory.com/9', 'community'),
    ];
    const check = ClaimCheck.judge(claims, pages, task({ fresh_days: 30 }), now);
    assert.equal(check?.ok, false);
    assert.match(String(check?.how), /^4건/);
    assert.ok(String(check?.how).length <= 80);
  });

  test('리서치 에이전트의 일반 일은 출처 단락이 꼭 있어야 한다 (검토 · 검증 일은 빼고)', () => {
    const researcher = task({ preset: 'researcher' });
    assert.equal(ClaimCheck.judge([], [], researcher, now)?.ok, false);
    assert.equal(ClaimCheck.judge([], [], task(), now), null, '다른 역할은 검사하지 않는다');
    assert.equal(ClaimCheck.required({ ...researcher, judging: true }), false);
    assert.equal(ClaimCheck.required({ ...researcher, kind: 'make' }), false);
  });

  test('하네스 검사에 더하기: 같은 이름은 바꾼다', () => {
    const line = { name: '출처', ok: true, how: '-', retried: false };
    const once = ClaimCheck.attach({ text: 'x', checks: [{ name: '결과물', ok: true }] }, line);
    const twice = ClaimCheck.attach(once, { ...line, ok: false });
    assert.deepEqual(
      (twice.checks as { name: string; ok: boolean }[]).map((c) => [c.name, c.ok]),
      [
        ['결과물', true],
        ['출처', false],
      ],
    );
    assert.equal(ClaimCheck.attach({ text: 'x' }, null).checks, undefined);
  });
});
