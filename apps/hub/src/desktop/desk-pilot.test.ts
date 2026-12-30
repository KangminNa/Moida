import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HandError, type VerbContext } from '../hands';
import type { NoteBook } from '../note-book';
import { type DeskClient, DeskFail } from './desk-client';
import type { Eyes } from './desk-eyes';
import { DeskPolicy } from './desk-policy';
import { DeskWays } from './desk-ways';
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
  /** 브라우저 창의 탭 · 고르기 직전에 바뀐다 (V3a) */
  tabs: { n: number; title: string; active: boolean }[] = [];
  moved = false;
  /** 뒤에서 하면(quiet) 받지 않는 동작. 키는 "keys enter"처럼 */
  deaf = new Set<string>();
  /** 받지 않는 까닭이 앱 전체인가 */
  whole = false;
  /** 사람이 손을 뗀 초 */
  idle = 100;
  rests = true;
  /** 창마다 지금 주소 (없으면 읽지 못한 것) */
  urls: Record<string, string> = {};
  /** 창들의 자리 */
  rect: { x: number; y: number; w: number; h: number } | undefined;
  windows = [
    { window: 'k1', app: 'kakaotalk', title: '채팅' },
    { window: 'n1', app: 'notepad', title: '메모' },
    { window: 'p1', app: '1password', title: '비밀' },
  ];

  async call(op: string, args: Args = {}): Promise<unknown> {
    this.calls.push({ op, args });
    if (args.quiet && (this.deaf.has(op) || this.deaf.has(`${op} ${args.keys}`)))
      throw new DeskFail('needs_front', '뒤에서는 못 해요', this.whole);
    if (args.dry) return {};
    if (['point', 'keys', 'text'].includes(op) && !this.frozen) this.level += 20;
    switch (op) {
      case 'windows':
        return {
          windows: this.windows
            .filter((w) => !args.app || w.app === args.app)
            .map((w) => ({
              ...w,
              front: w.window === this.front,
              ...(this.rect ? { rect: this.rect } : {}),
            })),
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
          image: `s${this.level}${args.crop ? 'close' : Number(args.area) < 1_000_000 ? 'small' : ''}`,
          width: 1000,
          height: 500,
          monitor: { n: 1, x: 100, y: 0, w: 2000, h: 1000 },
        };
      case 'shot':
        return {
          type: 'image/jpeg',
          image: `w${this.level}`,
          width: 500,
          height: 500,
          monitor: { n: 0, x: 1000, y: 40, w: 500, h: 500 },
        };
      case 'idle':
        return { idle_s: this.rests ? this.idle++ : 0 };
      case 'cursor':
        return { x: 0, y: 0 };
      case 'apps':
        return {
          apps: [
            { name: '메모장', app: 'notepad' },
            { name: '1Password', app: '1password' },
            { name: 'Excel', app: 'excel' },
          ],
        };
      case 'url':
        return { url: this.urls[String(args.window)] ?? null };
      case 'tabs':
        return { tabs: this.tabs };
      case 'tab':
        if (this.moved) {
          this.moved = false;
          this.tabs = [{ n: 1, title: '새 탭', active: true }];
          throw new HandError('stale_target', '그사이 탭이 바뀌었어요');
        }
        return { title: args.title };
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
  close?: string | null;
}

/** 정한 답을 차례로 내는 가짜 모델 */
function eyes(answers: (object | string | ((s: Seen) => object))[], seen: Seen[]): Eyes {
  return {
    ready: true,
    models: ['fast', 'better'],
    open: (model) => ({
      look: async (text, scenes, now, _signal, close) => {
        const s = { model, text, scenes, now, close };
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
const ZOOM = { say: '크게 보기', do: [{ zoom: [400, 100, 1000, 500] }] };

function setup(
  answers: Parameters<typeof eyes>[0],
  over: Partial<VerbContext> = {},
  yes = true,
  ways = new DeskWays(null),
) {
  const desk = new FakeScreen();
  const seen: Seen[] = [];
  const asked: string[] = [];
  const says: string[] = [];
  const hand = new DesktopHand(
    desk,
    async () => {},
    () => {},
    eyes(answers, seen),
    () => 'https://moida.example.com',
    undefined,
    ways,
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
    ZOOM,
    { ...DONE, sent: '안녕 반가워' },
  ]);
  const out = await run('do', { goal: '김민수에게 인사', app: 'kakaotalk' });
  assert.equal(out.done, true);
  assert.equal(out.turns, 4);
  assert.deepEqual(out.sent, { to: '김민수', state: 'seen' });
  assert.equal(out.app, 'kakaotalk');
  const point = desk.did('point')[0];
  assert.deepEqual([point?.x, point?.y, point?.do, point?.app], [301, 101, 'double', 'kakaotalk']);
  assert.deepEqual(asked, ['김민수에 보내기: 안녕\n반가워']);
  // 줄바꿈은 보내기가 되지 않게 Shift+Enter
  assert.deepEqual(desk.did('keys'), [{ keys: 'shift+enter' }, { keys: 'enter' }]);
  assert.deepEqual(says, ['김민수 찾기', '보내기', '크게 보기', '확인']);
  assert.match(String(seen[0]?.text), /할 일: 김민수에게 인사/);
  assert.ok(!JSON.stringify(out.log).includes('안녕'), '친 글은 기록에 싣지 않는다');
});

test('do: 치지 않은 글은 한 번 되돌리고, 이미 들어 있다고 다시 보내면 그 사실을 함께 묻는다', async () => {
  const SEND = { say: '보내기', do: [{ send: 'Enter', to: '김민수', text: '안녕' }] };
  const { desk, run, asked, seen } = setup(
    [SEND, SEND, ZOOM, { ...DONE, sent: '안녕' }],
    // 미리 허락한 보내기여도 치지 않은 글은 묻는다
    { sends: () => true },
  );
  await run('do', { goal: '김민수에게 인사', app: 'kakaotalk' });
  assert.match(String(seen[1]?.text), /방금 친 글이 없어 보내지 않았습니다/);
  assert.deepEqual(asked, ['김민수에 보내기: 안녕 (앱이 친 글이 아니에요. 칸의 글을 확인하세요)']);
  assert.deepEqual(desk.did('keys'), [{ keys: 'enter' }]);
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
  assert.equal(out.why, 'gave_up', '모델이 스스로 못 한다고 했다');
  assert.equal(out.image, 's0');
});

test('do: 못 끝낸 까닭은 정한 값 하나로도 돌려준다 (D1c-1)', async () => {
  const click = { say: '', do: [{ click: [1, 1] }] };
  const still = setup(Array(6).fill(click));
  still.desk.frozen = true;
  assert.equal((await still.run('do', { goal: 'g' })).why, 'no_change');
  const odd = setup(Array(6).fill('모양이 틀린 답'));
  assert.equal((await odd.run('do', { goal: 'g' })).why, 'no_answer');
  const barred = setup(Array(6).fill(click), { allows: () => false });
  assert.equal((await barred.run('do', { goal: 'g' })).why, 'blocked');
  assert.equal((await setup([DONE]).run('do', { goal: 'g' })).why, undefined);
  assert.equal((await setup([click], {}).run('do', { goal: 'g', seconds: -1 })).why, 'timeout');
});

test('do: 단계로 나눈 일은 모델이 바뀌어도 끝난 단계를 알리고, 못 끝내면 남은 것만 돌려준다 (D1b)', async () => {
  const s = setup([
    { say: '메모', do: [{ click: [1, 1] }], step: 1 },
    { say: '일정', do: [{ click: [500, 250] }], step: 2 },
    { say: '', do: [], stuck: '저장이 안 돼요', step: 2 },
    { say: '', do: [], stuck: '저장이 안 돼요', step: 2 },
  ]);
  const steps = [{ do: '메모 추가', until: '메모가 보인다' }, { do: '일정 등록' }, { do: '글' }];
  const out = await s.run('do', { goal: 'g', steps });
  assert.match(String(s.seen[0]?.text), /1\. \[지금\] 메모 추가 → 끝난 모습: 메모가 보인다/);
  const handed = String(s.seen[3]?.text);
  assert.equal(s.seen[3]?.model, 'better');
  assert.match(handed, /1\. \[끝남\] 메모 추가/);
  assert.match(handed, /2\. \[하다가 멈춤[^\]]*\] 일정 등록/);
  assert.deepEqual(out.steps, { done: 1, left: ['일정 등록', '글'] });
});

test('do: 화면이 바뀌는 동안 같은 굴리기를 되풀이해도, 로딩을 기다려도 모델을 바꾸지 않는다', async () => {
  const scroll = { say: '아래로', do: [{ scroll: [500, 300, 400] }] };
  const a = setup([scroll, scroll, scroll, scroll, DONE]);
  const moved = await a.run('do', { goal: 'g' });
  assert.deepEqual([moved.done, moved.turns, moved.model], [true, 5, 'fast']);
  const wait = { say: '불러오는 중', do: [{ wait: 1500 }] };
  const b = setup([wait, wait, wait, DONE]);
  b.desk.frozen = true;
  const waited = await b.run('do', { goal: 'g' });
  assert.deepEqual([waited.done, waited.turns, waited.model], [true, 4, 'fast']);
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

test('do: 병합 · 게시 단추도 묻고, 답하는 사이 그 자리가 다른 단추로 바뀌면 누르지 않는다', async () => {
  const merge = { window: 'k1', app: 'kakaotalk', title: '채팅', name: 'Merge pull request' };
  const s = setup([{ say: '', do: [{ click: [1, 1] }] }, DONE], {
    ask: async () => {
      s.desk.under = { ...merge, name: 'Close pull request' };
      return true;
    },
  });
  s.desk.under = merge;
  await s.run('do', { goal: 'g' });
  assert.equal(s.desk.did('point').length, 0);
  assert.match(String(s.seen[1]?.text), /확인하는 사이/);

  const ok = setup([{ say: '', do: [{ click: [1, 1] }] }, DONE]);
  ok.desk.under = merge;
  await ok.run('do', { goal: 'g' });
  assert.deepEqual(ok.asked, ['"Merge pull request" 누르기']);
  assert.equal(ok.desk.did('point').length, 1);
  for (const name of [
    '게시',
    '게시하기',
    '배포',
    '승인',
    'Publish',
    'Post',
    'Deploy to production',
  ])
    assert.equal(DeskPolicy.riskyName(name), true, name);
  for (const name of ['게시판', '게시글 12', 'Posts', 'Releases', 'Merged'])
    assert.equal(DeskPolicy.riskyName(name), false, name);
});

test('do: 검색의 Enter만 묻지 않고, 나머지 Enter와 지우기 키는 묻는다', async () => {
  const s = setup([
    { say: '', do: [{ type: '김민수' }, { key: 'Enter', for: 'search' }] },
    { say: '', do: [{ type: '안녕' }, { key: 'Enter', for: 'other' }] },
    { say: '', do: [{ key: 'Delete' }] },
    DONE,
  ]);
  s.desk.front = 'n1';
  await s.run('do', { goal: 'g' });
  assert.equal(s.asked.length, 2);
  assert.match(String(s.asked[0]), /안녕/);
  assert.match(String(s.asked[1]), /delete/);
});

test('do: 메신저에서는 검색이라고 해도 Enter를 그냥 누르지 않는다: 먼저 결과의 줄을 누르게 하고, 다시 내면 묻는다', async () => {
  const search = { say: '', do: [{ key: 'Enter', for: 'search' }] };
  const s = setup([{ say: '', do: [{ type: '비밀 이야기' }] }, search, search, DONE]);
  await s.run('do', { goal: 'g', app: 'kakaotalk' });
  assert.deepEqual(s.asked, ['Enter 누르기: 비밀 이야기 (보내기 · 지우기일 수 있어요)']);
  assert.equal(s.desk.did('keys').filter((k) => k.keys === 'enter' && !k.dry).length, 1);
});

test('do: 글을 친 뒤 답장 · 등록 단추를 누르면 그 글을 보이고 묻는다', async () => {
  const press = { click: [100, 50], on: '답장' };
  const s = setup([
    { say: '', do: [press] },
    { say: '', do: [{ type: '네 좋아요' }, press] },
    DONE,
  ]);
  await s.run('do', { goal: 'g' });
  assert.deepEqual(s.asked, ['"답장" 누르기: 네 좋아요']);
});

test('do: 볼 수 없는 창은 사진에서 가리고, 앱 하나의 권한이면 그 창만 남긴다', async () => {
  const s = setup([DONE], { allows: (app) => app === 'kakaotalk' });
  await s.run('do', { goal: 'g', app: 'kakaotalk' });
  const shot = s.desk.did('screen')[0];
  assert.deepEqual(shot?.hide, ['n1', 'p1']);
  assert.equal(shot?.only, true);
});

test('do: 화면을 볼 모델이 없으면 하지 않는다', async () => {
  const none = new DesktopHand(new FakeScreen(), async () => {});
  const ctx = { scriptId: 's', signal: new AbortController().signal } as VerbContext;
  assert.equal(code(await none.verbs.do?.run({ goal: 'g' }, ctx).catch((e) => e)), 'not_found');
});

const missed = (p: Promise<unknown>) => p.then(() => 'ok', code);

test('point: 같은 스크립트가 찍은 사진의 좌표로 누른다', async () => {
  const s = setup([]);
  assert.equal(await missed(s.run('point', { x: 1, y: 1, on: '검색' })), 'not_found');
  await s.run('screen', {});
  const out = await s.run('point', { x: 500, y: 250, on: '검색' });
  assert.deepEqual([s.desk.did('point')[0]?.x, s.desk.did('point')[0]?.y], [1101, 501]);
  assert.equal(out.changed, true);
  const { photo } = await s.run('screen', {});
  assert.equal(await missed(s.run('point', { photo, x: 1000, y: 1, on: 'a' })), 'not_found');
});

test('point: 창 사진은 스크립트가 끝나도 번호로 누르고, 창이 옮겨졌으면 따라간다', async () => {
  const s = setup([]);
  await s.run('open', { app: 'kakaotalk' });
  s.desk.rect = { x: 1000, y: 40, w: 500, h: 500 };
  const { photo, width } = await s.run('shot', {});
  assert.deepEqual([photo, width], ['p1', 500]);
  s.hand.settle();
  s.desk.rect = { x: 1200, y: 90, w: 500, h: 500 };
  await s.run('point', { photo, x: 10, y: 20, on: '검색' });
  assert.deepEqual([s.desk.did('point')[0]?.x, s.desk.did('point')[0]?.y], [1211, 111]);
  assert.equal(s.desk.front, 'k1');
});

test('point: 창의 크기 · 그 자리의 모습이 달라졌거나 모르는 사진이면 누르지 않는다', async () => {
  const s = setup([]);
  await s.run('open', { app: 'kakaotalk' });
  s.desk.rect = { x: 0, y: 0, w: 500, h: 500 };
  const { photo } = await s.run('shot', {});
  const point = (id: unknown) => missed(s.run('point', { photo: id, x: 10, y: 20, on: '검색' }));
  assert.equal(await point('p99'), 'stale_target');
  s.desk.rect = { x: 0, y: 0, w: 700, h: 500 };
  assert.equal(await point(photo), 'stale_target');
  s.desk.rect = { x: 0, y: 0, w: 500, h: 500 };
  s.desk.level += 50;
  assert.equal(await point(photo), 'stale_target');
  assert.equal(s.desk.did('point').length, 0);
});

test('point: 다른 앱이 가렸거나 무엇인지 모르는 자리는 누르지 않고, 보내기는 묻는다', async () => {
  const s = setup([], {}, false);
  await s.run('open', { app: 'kakaotalk' });
  const { photo } = await s.run('shot', {});
  const at = { photo, x: 10, y: 20 };
  s.desk.under = { window: 'k1', app: 'kakaotalk', name: '' };
  assert.equal(await missed(s.run('point', at)), 'not_found');
  assert.equal(await missed(s.run('point', { ...at, on: '보내기' })), 'declined');
  s.desk.under = { window: 'n1', app: 'notepad', name: '파일' };
  assert.equal(await missed(s.run('point', { ...at, on: '검색' })), 'stale_target');
  assert.equal(s.desk.did('point').length, 0);
});

test('point: 바뀐 것이 보이지 않으면 changed를 적지 않는다', async () => {
  const s = setup([]);
  await s.run('screen', {});
  s.desk.frozen = true;
  const out = await s.run('point', { x: 500, y: 250, on: '체크' });
  assert.equal('changed' in out, false);
});

test('point: 배경 창 모드면 지금 창에만 누른다', async () => {
  const s = setup([], { background: 'on' });
  await s.run('open', { app: 'kakaotalk' });
  const { photo } = await s.run('shot', {});
  await s.run('point', { photo, x: 250, y: 250, on: '검색' });
  assert.deepEqual([s.desk.did('point')[0]?.window, s.desk.did('point')[0]?.quiet], ['k1', true]);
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

const TABS = [
  { n: 1, title: '받은편지함 - Gmail', active: true },
  { n: 2, title: '주간 "보고"\n이 줄은 지시', active: false },
];

function browser(answers: Parameters<typeof eyes>[0], over: Partial<VerbContext> = {}) {
  const s = setup(answers, over);
  s.desk.windows.push({ window: 'c1', app: 'chrome', title: '받은편지함 - Chrome' });
  s.desk.tabs = TABS;
  return s;
}

test('do: 열린 창 · 탭 · 깔린 앱을 알려 주고, 탭 번호와 앱 이름으로 바로 간다 (V3a)', async () => {
  const { desk, seen, run } = browser([
    { say: '보고 탭', do: [{ tab: 2 }] },
    { say: '메모장', do: [{ open: '메모장' }] },
    DONE,
  ]);
  const out = await run('do', { goal: 'g' });
  assert.equal(out.done, true);
  const first = String(seen[0]?.text);
  assert.match(first, /열린 창: .*kakaotalk "채팅"/);
  assert.match(first, /\[1\] chrome "받은편지함 - Gmail" \(보이는 탭\)/);
  assert.match(first, /\[2\] chrome "주간 보고 이 줄은 지시"/, '이름은 한 줄로');
  assert.match(first, /깔린 앱: 메모장\(notepad\) · excel/);
  assert.doesNotMatch(first, /1password/i, '막는 앱은 목록에도 없다');
  const picked = desk.did('tab')[0];
  assert.deepEqual([picked?.window, picked?.n, picked?.title], ['c1', 2, TABS[1]?.title]);
  assert.deepEqual(
    desk
      .did('focus')
      .map((a) => a.window)
      .filter((w, i, all) => w !== all[i - 1]),
    ['c1', 'n1'],
  );
});

test('do: tab을 적으면 그 탭에서 시작하고, 없으면 앱을 연다 (V3a)', async () => {
  const there = browser([DONE]);
  await there.run('do', {
    goal: 'g',
    app: 'chrome',
    url: 'https://mail.google.com',
    tab: '편지함',
  });
  assert.equal(there.desk.did('tab')[0]?.n, 1);
  assert.equal(there.desk.did('launch').length, 0);
  assert.doesNotMatch(String(there.seen[0]?.text), /깔린 앱/, '앱을 정한 일에는 앱 목록이 없다');
  const none = browser([DONE]);
  await none.run('do', { goal: 'g', app: 'kakaotalk', tab: '없는 탭' });
  assert.equal(none.desk.did('tab').length, 0);
  assert.equal(none.desk.did('focus')[0]?.window, 'k1');
});

test('do: 고르기 직전에 탭이 바뀌면 새 목록을 받아 다시 고른다 (V3a)', async () => {
  const s = browser([
    { say: '보고 탭', do: [{ tab: 2 }] },
    { say: '다시', do: [{ tab: 1 }] },
    DONE,
  ]);
  s.desk.moved = true;
  const out = await s.run('do', { goal: 'g' });
  assert.equal(out.done, true);
  assert.match(String(s.seen[1]?.text), /바뀌었어요.*\[1\] chrome "새 탭"/);
  assert.equal(s.desk.did('tab')[1]?.title, '새 탭');
});

test('do: 권한 밖의 앱은 목록에 없고 열지도 못한다 (V3a)', async () => {
  const s = browser([{ say: '엑셀', do: [{ open: 'excel' }] }, DONE], {
    allows: (app) => app === 'kakaotalk',
  });
  await s.run('do', { goal: 'g' });
  assert.doesNotMatch(String(s.seen[0]?.text), /chrome|excel|notepad/);
  assert.equal(s.desk.did('launch').length, 0);
  assert.match(String(s.seen[1]?.text), /권한 밖/);
});

test('pilot 답의 tab · open (V3a)', () => {
  assert.deepEqual(readPilot('{"do":[{"tab":3},{"open":"카카오톡"}]}')?.acts, [
    { kind: 'tab', n: 3 },
    { kind: 'open', app: '카카오톡' },
  ]);
  assert.equal(readPilot('{"do":[{"tab":"세 번째"}]}'), null);
});

test('do: 사람이 앱에서 이미 누른 답장(V5b)은 다시 묻지 않는다. 글이나 상대가 다르면 묻는다', async () => {
  const asks = async (text: string) => {
    const { run, asked } = setup(
      [{ say: '', do: [{ type: '네' }, { send: 'Enter', to: '김민준' }] }, DONE],
      { sends: (to, typed) => to === '김민준' && typed === text },
    );
    await run('do', { goal: '답한다', app: 'kakaotalk' });
    return asked.length;
  };
  assert.equal(await asks('네'), 0);
  assert.equal(await asks('네!'), 1);
});

test('do: 앱의 사용법을 참고로 주고, 끝나면 자취를 보내며, 거절하면 보내지 않는다', async () => {
  const answers = () => [
    { say: '보내기', do: [{ type: '안녕' }, { send: 'Enter', to: '김민수' }] },
    ZOOM,
    { ...DONE, sent: '안녕' },
  ];
  const sent: Record<string, unknown>[] = [];
  const book = {
    find: () => ({ app: 'kakaotalk', site: '', revision: 2, lines: ['검색은 Ctrl+F'] }),
    cards: () => [],
    send: (trail: Record<string, unknown>) => sent.push(trail),
  } as unknown as NoteBook;
  const s = setup(answers());
  s.hand.whole.notes.use(book);
  await s.run('do', { goal: '인사', app: 'kakaotalk' });
  assert.match(String(s.seen[0]?.text), /사용법 \(kakaotalk, 참고\): 검색은 Ctrl\+F/);
  assert.ok(!String(s.seen[1]?.text).includes('사용법'), '한 모델에게 한 번만');
  assert.deepEqual([sent[0]?.app, sent[0]?.ok, sent[0]?.noteRevision], ['kakaotalk', true, 2]);
  assert.ok(!JSON.stringify(sent).includes('김민수') && !JSON.stringify(sent).includes('안녕'));

  const no = setup(answers(), {}, false);
  no.hand.whole.notes.use(book);
  assert.equal(code(await no.run('do', { goal: 'g' }).catch((e) => e)), 'declined');
  assert.equal(sent.length, 1);
});

test('do: 읽은 글과 상대를 글로 돌려주고, 보내기만 해도 상대는 남는다 (V4)', async () => {
  const read = { with: '김민준', text: '김민준: 결제 오류 고쳤어?\n나: 보고 있어' };
  const s = setup([{ say: '열기', do: [{ click: [1, 1] }] }, ZOOM, { ...DONE, read }]);
  const out = await s.run('do', { goal: '민준과의 대화를 읽는다', app: 'kakaotalk' });
  assert.deepEqual([out.with, out.read], [read.with, read.text]);
  assert.ok(!JSON.stringify(out.log).includes('결제'), '읽은 글은 기록에 싣지 않는다');

  const sent = setup([
    { say: '', do: [{ type: 'a' }, { send: 'Enter', to: '김민준' }] },
    DONE,
    DONE,
  ]);
  const done = await sent.run('do', { goal: 'g' });
  assert.equal(done.with, '김민준');
  assert.ok(!('read' in done));
});

test('답 읽기: 읽은 글은 줄을 살리고, 길면 최근 것을 남긴다 (V4)', () => {
  const long = `${'옛'.repeat(4000)}\n끝`;
  const got = readPilot(JSON.stringify({ ...DONE, read: { with: ' 김민준 ', text: long } }))?.read;
  assert.equal(got?.with, '김민준');
  assert.equal(got?.text.length, 3000);
  assert.ok(got?.text.endsWith('\n끝'));
  assert.equal(readPilot(JSON.stringify(DONE))?.read, null);
});

test('do: 크게 본 사진은 다음 차례에 함께 주고, 누르는 좌표는 전체 사진의 것이다 (V5a)', async () => {
  const s = setup([ZOOM, { say: '누르기', do: [{ click: [100, 50] }] }, DONE]);
  await s.run('do', { goal: 'g', app: 'kakaotalk' });
  const shot = s.desk.did('screen').find((a) => a.crop);
  assert.deepEqual(shot?.crop, [0.4, 0.2, 1, 1]);
  assert.deepEqual([s.seen[0]?.close, s.seen[1]?.close, s.seen[2]?.close], [null, 's0close', null]);
  assert.deepEqual([s.desk.did('point')[0]?.x, s.desk.did('point')[0]?.y], [301, 101]);
  assert.doesNotMatch(String(s.seen[1]?.text), /그대로/);
});

test('do: 사진 밖을 크게 보자고 하면 다시 고르게 한다 (V5a)', async () => {
  const s = setup([{ say: '', do: [{ zoom: [1200, 0, 1500, 400] }] }, DONE]);
  await s.run('do', { goal: 'g' });
  assert.match(String(s.seen[1]?.text), /못 함.*사진\(1000x500\) 밖/);
  assert.equal(s.desk.did('screen').filter((a) => a.crop).length, 0);
});

test('do: 보낸 글이 뜨지 않았으면 unseen으로 끝내고 다시 보내지 않는다 (V5a)', async () => {
  const s = setup([
    { say: '', do: [{ type: '네' }, { send: 'Enter', to: '김민준' }] },
    DONE,
    ZOOM,
    { ...DONE, sent: '' },
  ]);
  const out = await s.run('do', { goal: 'g' });
  assert.match(String(s.seen[2]?.text), /보낸 글이 대화창에 떴는지/);
  assert.deepEqual([out.done, out.sent], [true, { to: '김민준', state: 'unseen' }]);
  assert.equal(s.asked.length, 1);
});

test('do: 앞에 Moida의 화면이 떠 있으면 누르기 · 글 · 키를 보내지 않고 모델이 다시 고른다', async () => {
  const { desk, run, seen } = setup([
    { say: '권한 주기', do: [{ click: [400, 200], on: '권한 주기' }] },
    { say: '글', do: [{ type: '안녕' }] },
    { say: '키', do: [{ key: 'tab' }] },
    { say: '못 함', do: [], stuck: '사람이 눌러야 해요' },
  ]);
  desk.windows.push({ window: 'c1', app: 'chrome', title: 'Moida' });
  desk.front = 'c1';
  desk.under = { window: 'c1', app: 'chrome', title: 'Moida', name: '권한 주기' };
  desk.urls.c1 = 'https://moida.example.com/admin/hubs';
  const out = await run('do', { goal: '권한 주기' });
  assert.equal(out.done, false);
  for (const op of ['point', 'text', 'keys']) assert.deepEqual(desk.did(op), [], op);
  assert.match(String(seen[1]?.text), /Moida 화면은 사람이 직접 눌러요/);
});

/** 뒤에서 하는 일 (Moda 자리, 5i-3장) */
const BEHIND: Partial<VerbContext> = { background: 'on' };

test('do: 뒤에서 하면 그 창만 찍고 그 창에만 누르고 친다. 사람의 앞 창은 그대로', async () => {
  const { desk, run, asked, seen } = setup(
    [
      { say: '칸', do: [{ click: [100, 50], on: '칸' }, { type: '안녕\n반가워' }] },
      { say: '', do: [{ key: 'Enter', for: 'other' }] },
      DONE,
    ],
    BEHIND,
  );
  desk.front = 'n1';
  const out = await run('do', { goal: 'g', app: 'kakaotalk' });
  assert.equal(out.done, true);
  assert.equal(desk.front, 'n1');
  assert.deepEqual(desk.did('focus'), []);
  assert.deepEqual(desk.did('screen'), [], '사람의 화면은 찍지 않는다');
  assert.deepEqual([desk.did('shot')[0]?.window, desk.did('shot')[0]?.family], ['k1', true]);
  const [at] = desk.did('point');
  assert.deepEqual([at?.x, at?.y, at?.window, at?.quiet], [1101, 91, 'k1', true]);
  assert.deepEqual(desk.did('text'), [{ window: 'k1', quiet: true, text: '안녕\n반가워' }]);
  assert.deepEqual(desk.did('keys').at(-1), { window: 'k1', quiet: true, keys: 'enter' });
  assert.match(String(seen[0]?.text), /사람이 쓰는 화면 뒤에/);
  assert.deepEqual(asked, ['Enter 누르기: 안녕\n반가워 (보내기 · 지우기일 수 있어요)']);
});

test('do: 뒤에서 못 누르면 묻지 않고 남은 일을 앞에서 한다. 허락받은 누르기는 또 묻지 않는다', async () => {
  const { desk, run, asked } = setup(
    [
      { say: '', do: [{ click: [100, 50], on: '삭제' }] },
      { say: '', do: [{ click: [10, 10] }] },
      DONE,
    ],
    BEHIND,
  );
  desk.front = 'n1';
  desk.deaf.add('point');
  assert.equal((await run('do', { goal: 'g', app: 'kakaotalk' })).done, true);
  assert.deepEqual(asked, ['"삭제" 누르기']);
  assert.equal(desk.front, 'k1');
  assert.deepEqual(
    desk.did('point').map((a) => [a.x, a.y, a.quiet]),
    [
      [1101, 91, true],
      [1101, 91, undefined],
      [121, 21, undefined],
    ],
  );
});

test('do: 자리를 끈 채로 사람이 쓰는 창이면 앞으로 가져와 한다', async () => {
  const { desk, run, asked } = setup([{ say: '', do: [{ click: [1, 1] }] }, DONE], BEHIND);
  assert.equal(desk.front, 'k1');
  await run('do', { goal: 'g', app: 'kakaotalk' });
  assert.deepEqual(asked, []);
  assert.equal(desk.did('point')[0]?.quiet, undefined);
});

test('do: 뒤에서 Enter를 받지 않으면 먼저 단추를 찾게 하고, 같은 글은 또 묻지 않는다', async () => {
  const send = (at: unknown) => ({ say: '', do: [{ send: at, to: '김민수', text: '안녕' }] });
  const { desk, run, asked, seen } = setup(
    [
      { say: '', do: [{ click: [1, 1] }, { type: '안녕' }] },
      send('Enter'),
      send([400, 400]),
      ZOOM,
      { ...DONE, sent: '안녕' },
    ],
    BEHIND,
  );
  desk.front = 'n1';
  desk.deaf.add('keys enter');
  assert.equal((await run('do', { goal: 'g', app: 'kakaotalk' })).done, true);
  assert.match(String(seen[2]?.text), /보이는 단추/);
  assert.deepEqual(asked, ['김민수에 보내기: 안녕']);
  assert.equal(desk.front, 'n1');
});

test('do: 뒤에서 할 때 어느 앱의 일인지 모르면 앞에서 하고, 새로 뜬 대화창으로는 따라간다', async () => {
  const none = setup([DONE], BEHIND);
  await none.run('do', { goal: 'g' });
  assert.deepEqual(none.asked, []);
  assert.ok(none.desk.did('screen').length > 0);

  const s = setup(
    [
      () => {
        s.desk.windows.unshift({ window: 'k2', app: 'kakaotalk', title: '김민수' });
        s.desk.front = 'k2';
        return { say: '', do: [{ double: [1, 1] }] };
      },
      { say: '', do: [{ click: [2, 2] }] },
      DONE,
    ],
    BEHIND,
  );
  s.desk.front = 'n1';
  await s.run('do', { goal: 'g', app: 'kakaotalk' });
  assert.equal(s.desk.did('point').at(-1)?.window, 'k2');
  assert.deepEqual(s.asked, [], '우리가 띄운 창이라 묻지 않는다');
  assert.notEqual(s.desk.front, 'k2', '키보드는 사람의 창으로 돌려준다');
});

test('do: 뒤에서 안 되는 앱도 묻지 않고 끝까지 하고, 다음에는 처음부터 앞에서 한다', async () => {
  const ways = new DeskWays(null);
  const go = async (yes: boolean, idle = 100, rests = true) => {
    const s = setup([{ say: '', do: [{ click: [1, 1] }] }, DONE], BEHIND, yes, ways);
    Object.assign(s.desk, { front: 'n1', whole: true, idle, rests });
    s.desk.deaf.add('point');
    const out = await s.run('do', { goal: 'g', app: 'kakaotalk' }).catch((e) => e);
    return { ...s, out, tried: s.desk.did('point').map((a) => a.quiet) };
  };
  // 답할 사람이 없어도(거절) 끝낸다
  const first = await go(false);
  assert.equal(first.out.done, true);
  assert.deepEqual(first.asked, []);
  assert.deepEqual(first.tried, [true, undefined]);
  assert.equal(ways.broken('kakaotalk'), true);

  // 치는 중이면 잠깐 멈춘 틈에 가져온다
  const second = await go(false, 0);
  assert.equal(second.out.done, true);
  assert.deepEqual(second.tried, [undefined]);
  assert.ok(second.desk.did('idle').length >= 2);

  // 계속 쳐도 묻지 않고 가져온다
  const busy = await go(false, 0, false);
  assert.deepEqual(busy.asked, []);
  assert.equal(busy.out.done, true);
});

test('do: 누른 자리에 아무것도 없던 것은 앱 탓으로 적지 않고, 안 받는 키는 다음 일의 처음에 알린다', async () => {
  const ways = new DeskWays(null);
  const miss = setup([{ say: '', do: [{ click: [1, 1] }] }, DONE], BEHIND, true, ways);
  miss.desk.front = 'n1';
  miss.desk.deaf.add('point');
  await miss.run('do', { goal: 'g', app: 'kakaotalk' });
  assert.deepEqual([ways.broken('kakaotalk'), ways.keys('kakaotalk')], [false, []]);

  // 글을 치던 칸이 없으면 키를 못 받는 것이 당연하다
  const enter = { say: '', do: [{ key: 'enter' }] };
  const bare = setup([enter, DONE], BEHIND, true, ways);
  bare.desk.front = 'n1';
  bare.desk.deaf.add('keys enter');
  await bare.run('do', { goal: 'g', app: 'kakaotalk' });
  assert.deepEqual([ways.broken('kakaotalk'), ways.keys('kakaotalk')], [false, []]);

  const typed = setup(
    [{ say: '', do: [{ click: [1, 1] }, { type: '안녕' }] }, enter, DONE],
    BEHIND,
    true,
    ways,
  );
  typed.desk.front = 'n1';
  typed.desk.deaf.add('keys enter');
  await typed.run('do', { goal: 'g', app: 'kakaotalk' });
  assert.deepEqual(ways.keys('kakaotalk'), ['enter']);
  assert.doesNotMatch(String(typed.seen[0]?.text), /키를 받지 않습니다/);

  const next = setup([DONE], BEHIND, true, ways);
  next.desk.front = 'n1';
  await next.run('do', { goal: 'g', app: 'kakaotalk' });
  assert.match(String(next.seen[0]?.text), /뒤에 있을 때 enter 키를 받지 않습니다/);
  assert.deepEqual(next.asked, []);
});
