import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { PushReply } from '@moida/transcript';
import type { ShareLast } from './context-maker';
import { ShareBook } from './share-book';

// 붙인 것의 기록 (F3): 이 컴퓨터가 세는 것 · 서버의 목록 · 고치기 · 옛 서버
const NOW = Date.parse('2026-12-22T09:00:00Z');
const path = () => join(mkdtempSync(join(tmpdir(), 'share-book-')), 'log.json');
const last = (result: ShareLast['result'], ms: number, days = 0): ShareLast => ({
  at: new Date(NOW - days * 86_400_000).toISOString(),
  tool: 'codex',
  result,
  ms,
});
const items = (mark: string | null = null) => [{ planId: 'p', picks: [{ sessionId: 's', mark }] }];

function book(answer: (tool: string, args: object) => Promise<PushReply>, file = path()) {
  const calls: [string, Record<string, unknown>][] = [];
  const server = {
    call: (tool: string, args: object) => {
      calls.push([tool, args as Record<string, unknown>]);
      return answer(tool, args);
    },
  };
  return { it: new ShareBook(file, server, () => NOW), calls, file };
}
const none = async (): Promise<PushReply> => ({ value: {} });

test('30일 안의 수와 가운데 시간을 세고, 앱을 다시 켜도 잇는다. 글은 남기지 않는다', () => {
  const { it, file } = book(none);
  assert.deepEqual(it.view().counts, { attached: 0, none: 0, late: 0, ms: null });
  for (const l of [
    last('attached', 1_000, 31),
    last('attached', 4_000),
    last('none', 6_000),
    last('attached', 9_000),
    last('late', 11_500),
  ])
    it.add(l);
  const counts = { attached: 2, none: 1, late: 1, ms: 6_000 };
  assert.deepEqual(it.view().counts, counts);
  assert.deepEqual(book(none, file).it.view().counts, counts);
  const saved = JSON.parse(readFileSync(file, 'utf8')) as object[];
  assert.deepEqual(Object.keys(saved[0] ?? {}).sort(), ['at', 'ms', 'result']);
});

test('목록은 서버에서 읽는다. 옛 서버 · 끊긴 망이면 없는 채로 두고, 있던 목록은 지우지 않는다', async () => {
  let answer: () => Promise<PushReply> = async () => ({
    refused: { code: 'unknown_tool', message: '없는 도구' },
  });
  const { it } = book(() => answer());
  await it.refresh();
  assert.deepEqual([it.view().items, it.view().error], [null, null]);
  answer = async () => ({ value: { items: items() } });
  await it.refresh();
  assert.equal(it.view().items?.length, 1);
  answer = async () => Promise.reject(new Error('망'));
  await it.refresh();
  assert.equal(it.view().items?.length, 1);
});

test('고치기: 답의 목록으로 바꾸고, 거절 · 실패면 까닭을 보인다', async () => {
  let answer: () => Promise<PushReply> = async () => ({ value: { items: items('withhold') } });
  const { it, calls } = book(() => answer());
  const at = { planId: 'p', sessionId: 's', n: 2, mark: 'withhold' } as const;
  await it.mark(at);
  assert.equal(it.view().items?.[0]?.picks[0]?.mark, 'withhold');
  const { request_id, ...args } = calls[0]?.[1] ?? {};
  assert.match(String(request_id), /^[0-9a-f-]{36}$/);
  assert.deepEqual(args, { plan_id: 'p', session_id: 's', n: 2, mark: 'withhold' });
  answer = async () => ({ refused: { code: 'not_shared', message: '붙인 세션이 아니에요' } });
  await it.mark(at);
  assert.equal(it.view().error, '붙인 세션이 아니에요');
  answer = async () => Promise.reject(new Error('ECONNREFUSED'));
  await it.mark(at);
  assert.match(it.view().error ?? '', /다시 눌러 주세요/);
});

test('로그아웃하면 모두 지우고, 늦게 온 답은 버린다', async () => {
  let give: (r: PushReply) => void = () => {};
  const { it, file } = book(() => new Promise((resolve) => (give = resolve)));
  it.add(last('attached', 1_000));
  const waiting = it.refresh();
  it.clear();
  give({ value: { items: items() } });
  await waiting;
  assert.deepEqual(
    [it.view().items, it.view().counts.attached, existsSync(file)],
    [null, 0, false],
  );
});
