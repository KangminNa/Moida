import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConsoleEntry } from './console-entry';

// 앱에서 웹 콘솔 바로 열기 (5f): 입장권을 받으면 enter 주소, 못 받으면 그냥 콘솔 주소
const HUB = '0193e000-0000-7000-8000-0000000000b1';

function fakeFetch(status: number, body: unknown, seen: Request[] = []): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    seen.push(new Request(String(input), init));
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
}

test('입장권을 받으면 enter 주소에 실어 이 컴퓨터로 돌아오게 한다', async () => {
  const seen: Request[] = [];
  const entry = new ConsoleEntry(
    () => 'https://moida.test/',
    async () => 'hub-token',
    () => HUB,
    fakeFetch(200, { ticket: 'abc_DEF-1', expiresAt: '2026-12-18T00:01:00Z' }, seen),
  );
  const url = await entry.url();
  assert.equal(
    url,
    `https://moida.test/api/auth/enter?ticket=abc_DEF-1&return=${encodeURIComponent(`/admin?pc=${HUB}`)}`,
  );
  assert.equal(seen[0]?.url, 'https://moida.test/api/auth/enter-tickets');
  assert.equal(seen[0]?.method, 'POST');
  assert.equal(seen[0]?.headers.get('authorization'), 'Bearer hub-token');
});

test('서버가 거절하거나 닿지 않으면 그냥 콘솔 주소 (로그인 화면이 묻는다)', async () => {
  const refused = new ConsoleEntry(
    () => 'https://moida.test',
    async () => 't',
    () => HUB,
    fakeFetch(404, { code: 'not_found' }),
  );
  assert.equal(await refused.url(), `https://moida.test/admin?pc=${HUB}`);
  const down = new ConsoleEntry(
    () => 'https://moida.test',
    async () => 't',
    () => null,
    (async () => {
      throw new Error('ECONNREFUSED');
    }) as typeof fetch,
  );
  assert.equal(await down.url(), 'https://moida.test/admin');
});

test('서버를 모르면 열 주소가 없다', async () => {
  const entry = new ConsoleEntry(
    () => null,
    async () => 't',
    () => null,
  );
  assert.equal(await entry.url(), null);
});
