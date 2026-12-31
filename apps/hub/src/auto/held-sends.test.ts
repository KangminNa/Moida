import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import type { Confirm, ConfirmAnswer, ConfirmQuestion, LaterPress } from '../hands';
import type { LaterEnd } from '../page/page-later';
import { type HeldNeeds, HeldSends, type HeldView } from './held-sends';

// 자리에 없을 때 멈춰 두기 (docs/허브.md 8r장)

const FROM = { taskId: 'task-1', chatId: 'chat-1' };
const later: LaterPress = {
  ...{ tab: 'T1', url: 'https://mail.example/new', button: '보내기' },
  wrote: [{ name: '받는 사람', text: '김서연', now: '김서연' }],
  photo: async () => 'data:image/jpeg;base64,AA',
};
const question = (more: Partial<ConfirmQuestion> = {}): ConfirmQuestion => ({
  ...{ hand: 'desktop', verb: 'do', what: '"보내기" 누르기', target: null, goal: '주간 보고' },
  later,
  ...more,
});

function setup(t: { after(run: () => void): void }, over: Partial<HeldNeeds> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'held-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'hub-held.json');
  const told: string[][] = [];
  const said: string[][] = [];
  const pressed: string[] = [];
  const views: HeldView[] = [];
  let end: LaterEnd = 'sent';
  let answer: ConfirmAnswer = 'timeout';
  let asks = 0;
  const base: Confirm = {
    ask: async () => {
      asks += 1;
      return answer;
    },
  };
  const needs: HeldNeeds = {
    file,
    page: {
      press: async (at) => {
        pressed.push(at.button);
        return end;
      },
      show: async () => true,
    },
    tell: (...line) => void told.push(line),
    say: async (...line) => {
      said.push(line);
      return true;
    },
    alone: (run) => run(),
    changed: (view) => void views.push(view),
    ...over,
  };
  const held = new HeldSends(needs);
  return {
    ...{ file, told, said, pressed, held, needs, confirm: held.confirm(base) },
    item: () => views.at(-1)?.items[0],
    ends: (as: LaterEnd) => {
      end = as;
    },
    answers: (as: ConfirmAnswer) => {
      answer = as;
    },
    asks: () => asks,
  };
}

test('답이 없으면 멈춰 두고, 돌아와서 누르면 한 번만 누른다', async (t) => {
  const s = setup(t);
  assert.equal(await s.confirm.ask(question(), FROM), 'held');
  const item = s.item();
  assert.equal(item?.title, '"보내기" 누르기');
  assert.deepEqual(item?.fields, [{ label: '받는 사람', value: '김서연' }]);
  assert.equal(item?.direct, true);
  assert.match(item?.photo ?? '', /^data:image/);
  assert.deepEqual(s.told, [['task-1', 'held', '"보내기" 누르기 직전', 'send']]);
  const id = item?.id ?? '';
  await Promise.all([s.held.press({ do: 'send', id }), s.held.press({ do: 'send', id })]);
  await s.held.press({ do: 'send', id });
  assert.deepEqual(s.pressed, ['보내기']);
  assert.deepEqual(s.told.at(-1), ['task-1', 'done', '사람이 보냈어요', 'send']);
  assert.equal(s.item(), undefined);
});

test('사람이 답했거나, 이 컴퓨터의 Moda가 물은 것이 아니거나, 아이콘을 묻는 것이면 두지 않는다', async (t) => {
  const s = setup(t);
  s.answers(true);
  assert.equal(await s.confirm.ask(question(), FROM), true);
  s.answers(false);
  assert.equal(await s.confirm.ask(question(), FROM), false);
  s.answers('timeout');
  assert.equal(await s.confirm.ask(question()), 'timeout');
  const icon = { title: '맞나요', fields: [], icon: 'AA' };
  assert.equal(await s.confirm.ask(question({ detail: icon }), FROM), 'timeout');
  assert.equal(existsSync(s.file), false);
  assert.deepEqual(s.told, []);
});

test('잠긴 화면이면 묻지 않고 바로 멈춰 둔다', async (t) => {
  const s = setup(t, { locked: async () => true });
  assert.equal(await s.confirm.ask(question(), FROM), 'held');
  assert.equal(s.asks(), 0);
});

test('화면이 바뀌었으면 다시 채우게 하고, 확인 창에서 누르면 처음 일의 기록에 남는다', async (t) => {
  const s = setup(t);
  await s.confirm.ask(question(), FROM);
  s.ends('changed');
  await s.held.press({ do: 'send', id: s.item()?.id ?? '' });
  assert.equal(s.item()?.state, 'again');
  assert.equal(s.said[0]?.[0], 'chat-1');
  assert.match(s.said[0]?.[1] ?? '', /"보내기" 누르기까지 같은 내용으로 다시/);
  // 다시 채우는 동안 앞의 일이 끝났다는 줄이 늦게 와도 그대로다
  s.held.heard({ ...FROM, state: 'done' });
  assert.equal(s.item()?.state, 'again');
  // 또 자리에 없으면 다시 멈춰 둔다. 기록은 하나다
  const second = { taskId: 'task-2', chatId: 'chat-1' };
  assert.equal(await s.confirm.ask(question(), second), 'held');
  assert.equal(s.told.length, 1);
  await s.held.press({ do: 'send', id: s.item()?.id ?? '' });
  s.answers(true);
  assert.equal(await s.confirm.ask(question(), { ...second, taskId: 'task-3' }), true);
  assert.deepEqual(s.told.at(-1), ['task-1', 'done', '사람이 보냈어요', 'send']);
  assert.equal(s.item(), undefined);
});

test('다시 채우다가 묻지 못하고 끝나면 알리고 다시 누를 수 있다', async (t) => {
  const s = setup(t);
  await s.confirm.ask(question({ later: undefined }), FROM);
  assert.equal(s.item()?.direct, false);
  await s.held.press({ do: 'send', id: s.item()?.id ?? '' });
  assert.deepEqual(s.pressed, []);
  s.held.heard({ taskId: 'task-2', chatId: 'chat-9', state: 'done' });
  assert.equal(s.item()?.state, 'again');
  s.held.heard({ taskId: 'task-2', chatId: 'chat-1', state: 'failed' });
  assert.equal(s.item()?.state, 'held');
  assert.match(s.item()?.error ?? '', /다시 하다가 멈췄어요/);
});

test('눌렀는데 사이트가 받지 않았으면 다시 누르지 못하고, 붙지 못했으면 다시 누를 수 있다', async (t) => {
  const s = setup(t);
  await s.confirm.ask(question(), FROM);
  const id = s.item()?.id ?? '';
  s.ends('away');
  await s.held.press({ do: 'send', id });
  assert.equal(s.item()?.state, 'held');
  s.ends('refused');
  await s.held.press({ do: 'send', id });
  assert.equal(s.item()?.state, 'pressed');
  await s.held.press({ do: 'send', id });
  assert.equal(s.pressed.length, 2);
  assert.deepEqual(JSON.parse(readFileSync(s.file, 'utf8')), []);
  await s.held.press({ do: 'skip', id });
  assert.equal(s.told.filter(([, how]) => how === 'skipped').length, 0);
  assert.equal(s.item(), undefined);
});

test('앱을 다시 켜도 남아 있고, 하루가 지난 것은 지운다. 넘기면 건너뜀으로 남는다', async (t) => {
  const s = setup(t);
  await s.confirm.ask(question(), FROM);
  if (process.platform !== 'win32') assert.equal(statSync(s.file).mode & 0o777, 0o600);
  const again = new HeldSends(s.needs);
  again.open();
  const id = s.item()?.id ?? '';
  assert.equal(s.item()?.photo, null);
  await again.press({ do: 'skip', id });
  assert.deepEqual(s.told.at(-1), ['task-1', 'skipped', '사람이 넘겼어요', 'send']);
  await s.confirm.ask(question(), FROM);
  const [old] = JSON.parse(readFileSync(s.file, 'utf8')) as { at: string }[];
  const at = new Date(Date.now() - 25 * 3600_000).toISOString();
  writeFileSync(s.file, JSON.stringify([{ ...old, at }]));
  const late = new HeldSends(s.needs);
  late.open();
  assert.equal(s.item(), undefined);
});

test('화면이 잠겨 못 한 일은 잠금을 풀면 한 번 이어서 시키고, 끝나면 기록에 남는다', async (t) => {
  let online = false;
  const said: string[] = [];
  const s = setup(t, {
    say: async (_, text) => {
      said.push(text);
      return online;
    },
  });
  s.confirm.blocked?.(FROM, '회계 앱에\n전표 넣기');
  assert.equal(s.item()?.kind, 'unlock');
  assert.equal(s.item()?.title, '회계 앱에 전표 넣기');
  assert.deepEqual(s.told, [['task-1', 'held', '화면이 잠겨 있어 기다려요', 'unlock']]);
  s.held.unlocked();
  assert.deepEqual(said, [], '멈춘 일이 끝나기 전에는 시키지 않는다');
  s.held.heard({ ...FROM, state: 'done' });
  s.held.unlocked();
  await new Promise((r) => setImmediate(r));
  assert.equal(s.item()?.state, 'held', '보내지 못했으면 다음에 또');
  online = true;
  s.held.unlocked();
  s.held.unlocked();
  await new Promise((r) => setImmediate(r));
  assert.equal(said.length, 2);
  assert.match(said[1] ?? '', /잠금을 풀었어요/);
  s.answers(true);
  const second = { ...FROM, taskId: 'task-2' };
  assert.equal(await s.confirm.ask(question(), second), true);
  assert.equal(s.item()?.state, 'again', '물을 것이 더 있을 수 있다');
  s.held.heard({ ...second, state: 'done' });
  assert.deepEqual(s.told.at(-1), ['task-1', 'done', '잠금을 푼 뒤 이어서 했어요', 'unlock']);
  assert.equal(s.item(), undefined);
});

test('이어서 하다가 실패하면 저절로 되풀이하지 않는다. 보내기 앞에서 멈춘 것이 있으면 그것을 둔다', async (t) => {
  const s = setup(t);
  s.confirm.blocked?.(FROM, '전표 넣기');
  s.held.heard({ ...FROM, state: 'failed' });
  s.held.unlocked();
  s.held.heard({ ...FROM, taskId: 'task-2', state: 'failed' });
  s.held.unlocked();
  assert.equal(s.said.length, 1);
  assert.match(s.item()?.error ?? '', /다시 하다가 멈췄어요/);
  await s.held.press({ do: 'skip', id: s.item()?.id ?? '' });
  await s.confirm.ask(question(), FROM);
  s.confirm.blocked?.(FROM, '전표 넣기');
  assert.equal(s.item()?.kind, 'send');
});
