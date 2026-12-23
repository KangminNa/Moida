import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, test } from 'node:test';
import type { PushReply, Tool } from '@moida/transcript';
import type { ToolAnswer } from '../share/share-window';
import { HandoffBook } from './handoff-book';
import { type HandoffAnswer, HandoffConsent, type HandoffQuestion } from './handoff-consent';
import { HandoffDesk } from './handoff-desk';
import { HandoffError, type Place } from './handoff-place';

// 쓰던 도구에서 Moda에게 맡기기 (A2): 사람의 확인 없이는 열리지 않고, 이 앱이 연 세션만 보인다
const CHAT = '01900000-0000-7000-8000-000000000001';
const OTHER = '01900000-0000-7000-8000-000000000009';
let book: HandoffBook;
let sent: [string, Record<string, unknown>][];
let asks: HandoffQuestion[];
let answer: () => Promise<HandoffAnswer>;
let live: { connected: boolean; paused: boolean };
let busy: boolean;
let on: boolean;
let today: Date;
let place: Place | HandoffError;
let board: object[];
let refuse: string | null;

beforeEach(() => {
  book = new HandoffBook(join(mkdtempSync(join(tmpdir(), 'handoff-')), 'book.json'));
  book.use('https://a 노트북');
  sent = [];
  asks = [];
  answer = async () => 'once';
  live = { connected: true, paused: false };
  busy = false;
  on = true;
  today = new Date(2026, 11, 23, 9);
  place = { where: 'copy', folder: '/code/app', dirty: 2 };
  board = [];
  refuse = null;
});

function desk(waitMs = 1000): HandoffDesk {
  return new HandoffDesk(
    {
      on: () => on,
      skips: (cwd) => cwd === '/secret',
      live: () => live,
      place: {
        of: async (_cwd, where) => {
          if (place instanceof HandoffError) throw place;
          return { ...place, where };
        },
      },
      consent: new HandoffConsent({
        ask: (q) => {
          asks.push(q);
          return answer();
        },
        busy: () => busy,
        now: () => today,
      }),
      server: async (tool, args): Promise<PushReply> => {
        sent.push([tool, args as Record<string, unknown>]);
        if (refuse) return { refused: { code: 'x', message: refuse } };
        if (tool === 'ask_agent') return { value: { id: CHAT, copy: { branch: 'moida/1-a' } } };
        return { value: { news: [{ n: 7, kind: 'final', text: '다 했어요' }], cursor: 7, board } };
      },
      book,
      link: (id) => `https://a/admin?open=${id}`,
    },
    waitMs,
  );
}

const ask = (
  d: HandoffDesk,
  args: Record<string, unknown> = {},
  cwd = '/code/app',
  tool: Tool = 'claude_code',
) =>
  d.call({
    tool,
    name: 'moda_ask',
    cwd,
    args: { request_id: randomUUID(), message: '테스트 고쳐 줘', ...args },
  });
const check = (d: HandoffDesk, args: Record<string, unknown> = {}, tool: Tool = 'claude_code') =>
  d.call({ tool, name: 'moda_check', cwd: '/code/app', args });
const refused = (got: ToolAnswer, why: RegExp) => {
  assert.equal(got.isError, true, got.text);
  assert.match(got.text, why);
};

test('확인을 받고 사본에서 연다. 주소 · 브랜치 · 빠진 파일을 알린다', async () => {
  const got = await ask(desk(), { goal: '모두 통과' });
  assert.equal(got.isError, false, got.text);
  for (const part of [CHAT, `https://a/admin?open=${CHAT}`, 'moida/1-a', '2개는 사본에 없어요'])
    assert.ok(got.text.includes(part), part);
  const [tool, args] = sent[0] ?? [];
  assert.equal(tool, 'ask_agent');
  assert.deepEqual(
    { ...args, request_id: '' },
    {
      request_id: '',
      message: '테스트 고쳐 줘',
      goal: '모두 통과',
      work_dir: '/code/app',
      copy: true,
      from: 'claude_code',
    },
  );
  assert.equal(asks[0]?.fields[0]?.value, '테스트 고쳐 줘\n\n목표: 모두 통과');
});

test('긴 말도 확인 창에 줄이지 않고 보인다', async () => {
  const message = `${'가'.repeat(3000)} 끝`;
  await ask(desk(), { message });
  assert.equal(asks[0]?.fields[0]?.value, message);
});

test('막거나 답이 없으면 서버에 아무것도 보내지 않는다', async () => {
  answer = async () => 'no';
  refused(await ask(desk()), /맡기지 않겠다고/);
  answer = async () => 'timeout';
  refused(await ask(desk()), /답하지 않아/);
  assert.equal(sent.length, 0);
  assert.equal(book.list.length, 0);
});

test('답이 늦으면 먼저 돌아가고, 같은 request_id는 그 확인에 이어진다', async () => {
  let press: (a: HandoffAnswer) => void = () => {};
  answer = () =>
    new Promise((resolve) => {
      press = resolve;
    });
  const d = desk(20);
  const request_id = randomUUID();
  const first = await ask(d, { request_id });
  assert.equal(first.isError, false);
  assert.match(first.text, /아직 맡기지 않았어요/);
  assert.match((await check(d)).text, /확인 기다림 · 테스트 고쳐 줘/);
  const again = ask(d, { request_id });
  press('once');
  assert.ok((await again).text.includes(CHAT));
  assert.ok((await check(d, { task: request_id, wait_seconds: 1 })).text.includes(CHAT));
  assert.equal(asks.length, 1);
  assert.equal(sent.filter(([t]) => t === 'ask_agent').length, 1);
});

test('기다리는 확인은 셋까지', async () => {
  answer = () => new Promise(() => {});
  const d = desk(10);
  for (let i = 0; i < 3; i++) await ask(d);
  refused(await ask(d), /이미 많아요/);
});

test('오늘 묻지 않기: 같은 도구 · 폴더 · 자리에만, 그날만, Moda가 일하는 중이면 다시 묻는다', async () => {
  answer = async () => 'today';
  const d = desk();
  await ask(d);
  await ask(d);
  assert.equal(asks.length, 1);
  await ask(d, { where: 'here' });
  await ask(d, {}, '/code/app', 'codex');
  assert.equal(asks.length, 3);
  busy = true;
  await ask(d);
  assert.equal(asks.length, 4);
  busy = false;
  today = new Date(2026, 11, 24, 9);
  await ask(d);
  assert.equal(asks.length, 5);
});

test('폴더 없는 일은 늘 묻는다', async () => {
  place = { where: 'none', folder: null, dirty: 0 };
  answer = async () => 'today';
  const d = desk();
  await ask(d, { where: 'none' });
  await ask(d, { where: 'none' });
  assert.equal(asks.length, 2);
  assert.equal(asks[0]?.today, false);
  assert.equal('work_dir' in (sent[0]?.[1] ?? {}), false);
});

test('안 되는 것은 묻기 전에 거른다', async () => {
  const d = desk();
  refused(await ask(d, {}, '/secret'), /모으지 않는 폴더/);
  refused(await ask(d, { request_id: '1' }), /UUID/);
  refused(await ask(d, { message: ' ' }), /message/);
  refused(await ask(d, { where: 'there' }), /copy · here · none/);
  live = { connected: true, paused: true };
  refused(await ask(d), /멈춤/);
  live = { connected: false, paused: false };
  refused(await ask(d), /연결되지/);
  live = { connected: true, paused: false };
  place = new HandoffError('Moda가 쓸 수 없는 폴더예요');
  refused(await ask(d), /쓸 수 없는/);
  on = false;
  refused(await ask(d), /꺼져/);
  assert.deepEqual([asks.length, sent.length], [0, 0]);
});

test('서버가 거절한 까닭을 그대로 전하고, 같은 request_id로 다시 할 수 있다', async () => {
  refuse = '사본이 너무 많아요';
  const d = desk();
  const request_id = randomUUID();
  refused(await ask(d, { request_id }), /사본이 너무 많아요/);
  refuse = null;
  assert.ok((await ask(d, { request_id })).text.includes(CHAT));
});

test('이 앱이 연 세션에만 묻지 않고 잇고, 남의 세션은 보지도 못한다', async () => {
  const d = desk();
  await ask(d);
  const more = await ask(d, { task: CHAT, message: '이름도 바꿔 줘' });
  assert.equal(more.isError, false, more.text);
  assert.equal(asks.length, 1);
  assert.equal(sent[1]?.[1].chat_id, CHAT);
  refused(await ask(d, { task: OTHER }), /맡긴 세션이 아니에요/);
  refused(await check(d, { task: OTHER }), /맡긴 세션이 아니에요/);
  assert.equal(sent.length, 2);
});

test('보기: 상태와 소식, 목록은 이 도구에서 맡긴 것만', async () => {
  const d = desk();
  await ask(d);
  board = [
    { chat_id: CHAT, state: 'done', ask: null, turns: 1 },
    { chat_id: OTHER, state: 'done' },
  ];
  const one = await check(d, { task: CHAT, after: 3, wait_seconds: 99 });
  assert.match(one.text, /끝남[\s\S]*after: 7[\s\S]*\[final\] 다 했어요/);
  assert.deepEqual(sent[1]?.[1], { chat_id: CHAT, wait_seconds: 25, after: 3 });
  const list = (await check(d)).text;
  assert.match(list, /끝남 · 테스트 고쳐 줘/);
  assert.equal(list.includes(OTHER), false);
  assert.match((await check(d, {}, 'codex')).text, /없어요/);
});

test('소식은 같은 도구 · 폴더에 한 번만. 물음도 알리고, 이어서 끝나면 다시', async () => {
  const d = desk();
  assert.equal(await d.news('claude_code', '/code/app'), '');
  assert.equal(sent.length, 0);
  await ask(d);
  const now = { chat_id: CHAT, state: 'working', ask: null as string | null, turns: 1 };
  board = [now];
  assert.equal(await d.news('claude_code', '/code/app'), '');
  now.state = 'done';
  assert.equal(await d.news('codex', '/code/app'), '');
  assert.equal(await d.news('claude_code', '/code/other'), '');
  const said = await d.news('claude_code', '/code/app/src');
  assert.match(said, /끝남 · 테스트 고쳐 줘 · task/);
  assert.equal(said.includes('{{'), false);
  assert.equal(await d.news('claude_code', '/code/app'), '');
  now.turns = 2;
  now.ask = '어느 쪽?';
  assert.match(await d.news('claude_code', '/code/app'), /사용자에게 물음/);
});

test('장부는 다시 켜도 남고, 다른 서버로 로그인하면 빈다', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'handoff-')), 'b.json');
  const one = new HandoffBook(file);
  one.use('a');
  const entry = { tool: 'codex' as const, cwd: null, title: 't', branch: null, at: '', told: null };
  for (let i = 0; i < 60; i++) one.add({ ...entry, chatId: String(i) });
  const again = new HandoffBook(file);
  again.use('a');
  assert.equal(again.list.length, 50);
  assert.equal(again.list[0]?.chatId, '59');
  again.use('b');
  assert.equal(new HandoffBook(file).list.length, 0);
});
