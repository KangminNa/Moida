import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HandError, type VerbContext } from '../hands';
import type { DeskClient } from './desk-client';
import type { Eyes } from './desk-eyes';
import { DesktopHand } from './desktop-hand';
import { readPilot } from './pilot-answer';

// 화면의 흐름을 보며 하기 (V1, docs/허브.md 5m장): 손가락과 모델은 가짜로. 진짜 앱에서의 모습은 그 컴퓨터에서 사람이 본다

type Args = Readonly<Record<string, unknown>>;

/** 메신저와 메모장이 떠 있는 가짜 화면. 손대면 화면(level)이 바뀐다 */
class FakeScreen implements DeskClient {
  calls: { op: string; args: Args }[] = [];
  front = 'k1';
  level = 0;
  /** 손대도 바뀌지 않는 화면 */
  frozen = false;
  /** 그 자리에 있는 것 */
  under: Record<string, unknown> = { window: 'k1', app: 'kakaotalk', title: '채팅', name: '' };
  windows = [
    { window: 'k1', app: 'kakaotalk', title: '채팅' },
    { window: 'n1', app: 'notepad', title: '메모' },
    { window: 'p1', app: '1password', title: '비밀' },
  ];

  async call(op: string, args: Args = {}): Promise<unknown> {
    this.calls.push({ op, args });
    if (['point', 'keys', 'text'].includes(op) && !this.frozen) this.level += 20;
    switch (op) {
      case 'windows':
        return {
          windows: this.windows
            .filter((w) => !args.app || w.app === args.app)
            .map((w) => ({ ...w, front: w.window === this.front })),
        };
      case 'front':
        return this.windows.find((w) => w.window === this.front) ?? null;
      case 'focus':
        this.front = String(args.window);
        return { front: true };
      case 'at':
        return this.under;
      case 'thumb':
        return { gray: Buffer.alloc(96 * 60, this.level % 256).toString('base64') };
      case 'screen':
        return {
          type: 'image/jpeg',
          image: `s${this.level}${Number(args.area) < 1_000_000 ? 'small' : ''}`,
          width: 1000,
          height: 500,
          monitor: { n: 1, x: 100, y: 0, w: 2000, h: 1000 },
        };
      case 'cursor':
        return { x: 0, y: 0 };
      default:
        return {};
    }
  }

  close(): void {}

  did(op: string): Args[] {
    return this.calls.filter((c) => c.op === op).map((c) => c.args);
  }
}

interface Seen {
  model: string;
  text: string;
  scenes: readonly string[];
  now: string;
}

/** 정한 답을 차례로 내는 가짜 모델 */
function eyes(answers: (object | string | ((s: Seen) => object))[], seen: Seen[]): Eyes {
  return {
    ready: true,
    models: ['fast', 'better'],
    open: (model) => ({
      look: async (text, scenes, now) => {
        const s = { model, text, scenes, now };
        seen.push(s);
        const a = answers.shift() ?? { do: [], stuck: '답이 없어요' };
        const out = typeof a === 'function' ? a(s) : a;
        return typeof out === 'string' ? out : JSON.stringify(out);
      },
      close: () => {},
    }),
  };
}

const DONE = { say: '확인', do: [], done: true, stuck: null };

function setup(answers: Parameters<typeof eyes>[0], over: Partial<VerbContext> = {}, yes = true) {
  const desk = new FakeScreen();
  const seen: Seen[] = [];
  const asked: string[] = [];
  const says: string[] = [];
  const hand = new DesktopHand(
    desk,
    async () => {},
    () => {},
    eyes(answers, seen),
  );
  const ctx: VerbContext = {
    scriptId: 's',
    signal: new AbortController().signal,
    allows: () => true,
    site: () => true,
    ask: async (what) => {
      asked.push(what);
      return yes;
    },
    turn: ({ say }) => says.push(say),
    ...over,
  };
  const run = (verb: string, args: Args) => {
    const v = hand.verbs[verb];
    assert.ok(v, verb);
    return v.run(args, ctx) as Promise<Record<string, unknown>>;
  };
  return { desk, seen, asked, says, hand, run };
}

const code = (e: unknown) => (e instanceof HandError ? e.code : String(e));

test('do: 사진의 좌표를 화면의 자리로 바꿔 누르고, 보내기는 진짜 친 글로 한 번 묻는다', async () => {
  const { desk, run, asked, says, seen } = setup([
    { say: '김민수 찾기', do: [{ double: [100, 50], on: '김민수' }] },
    {
      say: '보내기',
      do: [{ type: '안녕\n반가워' }, { send: 'Enter', to: '김민수', text: '다른 말' }],
    },
    DONE,
  ]);
  const out = await run('do', { goal: '김민수에게 인사', app: 'kakaotalk' });
  assert.equal(out.done, true);
  assert.equal(out.turns, 3);
  assert.equal(out.app, 'kakaotalk');
  const point = desk.did('point')[0];
  assert.deepEqual([point?.x, point?.y, point?.do, point?.app], [301, 101, 'double', 'kakaotalk']);
  assert.deepEqual(asked, ['김민수에 보내기: 안녕\n반가워']);
  // 줄바꿈은 보내기가 되지 않게 Shift+Enter
  assert.deepEqual(desk.did('keys'), [{ keys: 'shift+enter' }, { keys: 'enter' }]);
  assert.deepEqual(says, ['김민수 찾기', '보내기', '확인']);
  assert.match(String(seen[0]?.text), /할 일: 김민수에게 인사/);
  assert.ok(!JSON.stringify(out.log).includes('안녕'), '친 글은 기록에 싣지 않는다');
});

test('do: 동작 사이에 바뀐 장면을 시간 순으로 함께 보낸다', async () => {
  const { seen, run } = setup([
    { say: '1', do: [{ click: [1, 1] }, { type: 'a' }, { type: 'b' }] },
    DONE,
  ]);
  await run('do', { goal: 'g' });
  assert.deepEqual(seen[1]?.scenes, ['s20small', 's40small']);
  assert.equal(seen[1]?.now, 's60');
});

test('do: 생각하는 사이 화면이 크게 바뀌면 그 답은 버리고 다시 묻는다', async () => {
  const at: { desk?: FakeScreen } = {};
  const s = setup([
    () => {
      if (at.desk) at.desk.level += 50;
      return { say: '낡은 답', do: [{ click: [1, 1] }] };
    },
    { say: '새 답', do: [{ click: [500, 250] }] },
    DONE,
  ]);
  at.desk = s.desk;
  await s.run('do', { goal: 'g' });
  assert.equal(s.desk.did('point').length, 1);
  assert.match(String(s.seen[1]?.text), /생각하는 사이/);
});

test('do: 사람이 다른 창을 앞으로 가져와도 하던 창으로 돌아와 글을 쓴다', async () => {
  const at: { desk?: FakeScreen } = {};
  const s = setup([
    () => {
      if (at.desk) at.desk.front = 'n1';
      return { say: '쓰기', do: [{ type: 'a' }] };
    },
    DONE,
  ]);
  at.desk = s.desk;
  await s.run('do', { goal: 'g', app: 'kakaotalk' });
  assert.deepEqual(s.desk.did('focus').at(-1), { window: 'k1' });
  assert.equal(s.desk.front, 'k1');
});

test('do: 두 번 나아가지 못하면 다음 모델, 그래도 막히면 까닭과 화면을 돌려준다', async () => {
  const click = { say: '누르기', do: [{ click: [1, 1] }] };
  const s = setup([click, click, { say: '', do: [], stuck: '로그인이 필요해요' }]);
  s.desk.frozen = true;
  const out = await s.run('do', { goal: 'g' });
  assert.deepEqual(
    s.seen.map((x) => x.model),
    ['fast', 'fast', 'better'],
  );
  assert.equal(out.done, false);
  assert.equal(out.stuck, '로그인이 필요해요');
  assert.equal(out.image, 's0');
});

test('do: 막는 앱 · 권한 밖은 누르지 않고 모델에게 알린다, 위험한 이름은 묻는다', async () => {
  const s = setup([{ say: '', do: [{ click: [1, 1] }] }, DONE]);
  s.desk.under = { window: 'p1', app: '1password', title: '비밀', name: '' };
  await s.run('do', { goal: 'g' });
  assert.equal(s.desk.did('point').length, 0);
  assert.match(String(s.seen[1]?.text), /못 함/);

  const no = setup([{ say: '', do: [{ click: [1, 1], on: '삭제' }] }], {}, false);
  assert.equal(code(await no.run('do', { goal: 'g' }).catch((e) => e)), 'declined');
  assert.deepEqual(no.asked, ['"삭제" 누르기']);
  assert.equal(no.desk.did('point').length, 0);
});

test('do: 검색의 Enter만 묻지 않고, 나머지 Enter와 지우기 키는 묻는다', async () => {
  const s = setup([
    { say: '', do: [{ type: '김민수' }, { key: 'Enter', for: 'search' }] },
    { say: '', do: [{ type: '안녕' }, { key: 'Enter', for: 'other' }] },
    { say: '', do: [{ key: 'Delete' }] },
    DONE,
  ]);
  await s.run('do', { goal: 'g' });
  assert.equal(s.asked.length, 2);
  assert.match(String(s.asked[0]), /안녕/);
  assert.match(String(s.asked[1]), /delete/);
});

test('do: 볼 수 없는 창은 사진에서 가리고, 앱 하나의 권한이면 그 창만 남긴다', async () => {
  const s = setup([DONE], { allows: (app) => app === 'kakaotalk' });
  await s.run('do', { goal: 'g', app: 'kakaotalk' });
  const shot = s.desk.did('screen')[0];
  assert.deepEqual(shot?.hide, ['n1', 'p1']);
  assert.equal(shot?.only, true);
});

test('do: 화면을 볼 모델이 없거나 배경 창 모드면 하지 않는다', async () => {
  const none = new DesktopHand(new FakeScreen(), async () => {});
  const ctx = { signal: new AbortController().signal } as VerbContext;
  assert.equal(code(await none.verbs.do?.run({ goal: 'g' }, ctx).catch((e) => e)), 'not_found');
  const quiet = setup([DONE], { background: 'on' });
  assert.equal(code(await quiet.run('do', { goal: 'g' }).catch((e) => e)), 'needs_front');
});

test('point: 마지막 screen 사진의 좌표로 누른다', async () => {
  const s = setup([]);
  assert.equal(code(await s.run('point', { x: 1, y: 1 }).catch((e) => e)), 'not_found');
  await s.run('screen', {});
  await s.run('point', { x: 500, y: 250 });
  assert.deepEqual([s.desk.did('point')[0]?.x, s.desk.did('point')[0]?.y], [1101, 501]);
  assert.equal(code(await s.run('point', { x: 1000, y: 1 }).catch((e) => e)), 'not_found');
});

test('답 읽기: 키 이름을 맞추고, 모르는 명령이 하나라도 있으면 전부 못 읽은 것', () => {
  assert.deepEqual(
    readPilot('```json\n{"do":[{"key":"Control+F"},{"key":"ArrowDown"}]}\n```')?.acts,
    [
      { kind: 'key', key: 'ctrl+f', why: '' },
      { kind: 'key', key: 'down', why: '' },
    ],
  );
  assert.equal(readPilot('{"do":[{"click":[1,1]},{"fly":1}]}'), null);
  assert.equal(readPilot('모르겠어요'), null);
});
