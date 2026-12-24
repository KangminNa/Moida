import assert from 'node:assert/strict';
import { type TestContext, test } from 'node:test';
import type { DeskClient } from '../desktop/desk-client';
import type { LocalScripts, RunExtra } from '../local/local-scripts';
import { PcWatchTools } from '../local/pc-watch-tools';
import { Permits } from '../permits';
import { type Envelope, Protocol } from '../protocol';
import { ChatReader } from './chat-reader';
import { ReplyWatches, type WatchView } from './reply-watches';

// 지켜보기 한 벌 (V5b): 도구 → 허락 → 깨움 → 답 → 사람이 누름 → 보내기

const TASK = '0193e000-0000-7000-8000-0000000000d1';
const NEXT = '0193e000-0000-7000-8000-0000000000d2';
const grant = {
  id: '0193e000-0000-7000-8000-0000000000a1',
  hand: 'desktop',
  target: 'Chrome',
  mode: 'write',
  localOff: false,
} as const;

function setup(t: TestContext) {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: 1_800_000_000_000 });
  const w = {
    lines: [
      ['them', '안녕하세요'],
      ['me', '네 안녕하세요'],
    ] as string[][],
    group: false,
    gray: 0,
    ready: true,
    consent: true as boolean | 'timeout',
    asks: 0,
    paused: false,
    sent: [] as Record<string, unknown>[],
    runs: [] as { taskId: string; script: unknown; extra: RunExtra }[],
    views: [] as readonly WatchView[],
    online: true,
  };
  const window = { window: 'w1', app: 'Chrome', title: '메신저', front: true, minimized: false };
  const desk = {
    call: async (op: string) => {
      if (op === 'windows') return { windows: [window, { ...window, window: 'w2', app: 'Mail' }] };
      if (op === 'thumb') return { gray: Buffer.alloc(5760, w.gray).toString('base64') };
      if (op === 'shot') return { image: 'x' };
      throw new Error(op);
    },
  } as unknown as DeskClient;
  const scripts = {
    get permitsNow() {
      return new Permits(w.paused, [grant]);
    },
    run: (taskId: string, script: unknown, _dry: boolean, _req: string | null, extra: RunExtra) => {
      w.runs.push({ taskId, script, extra });
      return 's1';
    },
    wait: async () => {
      const script = w.runs.at(-1)?.script as { steps: { args: { goal: string } }[] } | undefined;
      const text = script?.steps[0]?.args.goal.split('\n\n')[1] ?? '';
      assert.equal(w.runs.at(-1)?.extra.sends?.('김서준', text), false, '다른 사람은 다시 묻는다');
      assert.equal(w.runs.at(-1)?.extra.sends?.('김민준', `${text}!`), false, '다른 글도');
      assert.equal(w.runs.at(-1)?.extra.sends?.('김민준', text), true);
      assert.equal(w.runs.at(-1)?.extra.sends?.('김민준', text), false, '한 번만');
      return { result: { outputs: [{ sent: { state: 'seen' } }] }, summary: null };
    },
  } as unknown as LocalScripts;
  const watches = new ReplyWatches({
    desk,
    reader: new ChatReader(desk, async () =>
      JSON.stringify({ with: '김민준', lines: w.lines, typing: false, group: w.group }),
    ),
    ready: () => w.ready,
    siteOf: async () => 'chat.example.com',
    consent: async () => {
      w.asks += 1;
      return w.consent;
    },
    show: (views) => {
      w.views = views;
    },
  });
  watches.attach(scripts);
  const send = (type: string, data: Readonly<Record<string, unknown>>) => {
    if (!w.online) return null;
    const id = crypto.randomUUID();
    const msg = { type, id, ts: new Date().toISOString(), data };
    assert.deepEqual(Protocol.problems('up', msg), []);
    w.sent.push({ id, ...data });
    return id;
  };
  const take = (type: string, data: Record<string, unknown>) =>
    watches.take({ type, id: 'e', ts: '', data } as unknown as Envelope, send as never);
  take('grants', {});
  const settle = async () => {
    for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
  };
  const pass = async (seconds: number) => {
    for (let s = 0; s < seconds; s += 3) {
      t.mock.timers.tick(3000);
      await settle();
    }
  };
  t.after(() => watches.stopAll('app_closed'));
  const tools = new PcWatchTools(watches);
  const call = (name: string, args: object, task = TASK) =>
    tools.call(task, name, args as Record<string, unknown>) as Promise<Record<string, unknown>>;
  const say = (text: string) => {
    w.lines = [...w.lines, ['them', text]];
    w.gray += 40;
  };
  return { w, watches, take, pass, settle, call, say };
}

const open = { with: '김민준', app: 'chrome' };

test('지켜보기 → 새 말 → 답 쓰기 → 사람이 고쳐 보내기. 서버에는 말이 가지 않는다', async (t) => {
  const { w, watches, take, pass, settle, call, say } = setup(t);
  const opened = await call('pc_watch', open);
  assert.equal(opened.state, 'watching');
  assert.equal(opened.max, 10);
  assert.equal(w.asks, 1);
  const id = opened.watch_id as string;
  assert.deepEqual(watches.hello, { watches: [id] });
  assert.equal((await call('pc_watch', open)).watch_id, id, '같은 상대는 하나');
  assert.equal(w.asks, 1);

  await pass(9);
  say('비밀 자료 언제 돼요?');
  await pass(45);
  assert.equal(w.sent.at(-1)?.state, 'heard');
  assert.equal(w.sent.at(-1)?.n, 1);
  // 서버가 새 회차를 열 때까지 15초마다 다시 묻는다
  const before = w.sent.length;
  await pass(30);
  assert.equal(w.sent.length, before + 2);
  take('watch.turn', { watchId: id, n: 1, state: 'working', taskId: NEXT });

  const read = await call('pc_watch_read', { watch_id: id }, NEXT);
  assert.deepEqual(read.new, [{ who: 'them', text: '비밀 자료 언제 돼요?' }]);
  await call('pc_answer', { watch_id: id, text: '비밀 답' }, NEXT);
  const draft = w.views[0]?.draft;
  assert.equal(draft?.text, '비밀 답');
  assert.deepEqual(draft?.said, ['비밀 자료 언제 돼요?']);
  assert.equal(w.runs.length, 0, '누르기 전에는 아무것도 하지 않는다');

  watches.answer(draft?.id ?? '', true, '  ');
  await settle();
  assert.equal(w.runs.length, 0, '다 지우고 누르면 보내지 않는다');
  watches.answer(draft?.id ?? '', true, '비밀 고친 답');
  await settle();
  assert.equal(w.runs[0]?.taskId, NEXT);
  assert.match(JSON.stringify(w.runs[0]?.script), /비밀 고친 답/);
  assert.equal(JSON.stringify(w.runs[0]?.extra.logged).includes('비밀'), false);
  assert.equal(w.runs[0]?.extra.watchId, id);
  assert.equal(w.views[0]?.replies, 1);
  assert.equal(JSON.stringify(w.sent).includes('비밀'), false);

  await call('pc_watch_stop', { watch_id: id });
  assert.equal(w.sent.at(-1)?.reason, 'moda');
  assert.deepEqual(w.views, []);
  await assert.rejects(call('pc_watch_read', { watch_id: id }), { code: 'not_found' });
});

test('시작하지 않는 경우: 허락 안 함 · 시간 지남 · 단체방 · 열린 대화 없음 · 권한 · 모델', async (t) => {
  const { w, call } = setup(t);
  const code = (args: object, expected: string) =>
    assert.rejects(call('pc_watch', args), { code: expected }, expected);
  w.consent = false;
  await code(open, 'declined');
  w.consent = 'timeout';
  await code(open, 'unconfirmed');
  w.consent = true;
  await code({ ...open, with: '이서연' }, 'not_open');
  await code({ ...open, app: 'Mail' }, 'no_grant');
  await code({ ...open, hours: 13 }, 'invalid_input');
  w.group = true;
  await code(open, 'group');
  w.group = false;
  w.paused = true;
  await code(open, 'paused');
  w.paused = false;
  w.ready = false;
  await code(open, 'no_model');
  assert.equal(w.sent.length, 0);
});

test('끊긴 사이 끝난 것은 다시 붙으면 알린다. 웹의 멈추기 · 서버의 거절도 끝낸다', async (t) => {
  const { w, watches, take, settle, call } = setup(t);
  const first = await call('pc_watch', open);
  w.online = false;
  watches.stopAll('halted');
  assert.deepEqual(watches.hello, { watches: [first.watch_id] }, '아직 알리지 못했다');
  w.online = true;
  take('welcome', {});
  await settle();
  assert.equal(w.sent.at(-1)?.reason, 'halted');
  assert.deepEqual(watches.hello, { watches: [] });

  const second = await call('pc_watch', open);
  take('watch.off', { watchId: second.watch_id });
  assert.equal(w.sent.at(-1)?.reason, 'person');

  await call('pc_watch', open);
  take('error', { re: w.sent.at(-1)?.id, code: 'not_my_task', message: '' });
  assert.equal(w.sent.at(-1)?.reason, 'refused');
  assert.deepEqual(w.views, []);
});
