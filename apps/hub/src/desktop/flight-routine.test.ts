import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { BookFile } from '../book-file';
import type { VerbContext } from '../hands';
import { NoteBook } from '../note-book';
import { RoutineBook } from '../routine-book';
import type { DeskClient } from './desk-client';
import type { Eyes } from './desk-eyes';
import { DesktopHand } from './desktop-hand';
import { FlightRoutine } from './flight-routine';
import { readPilot } from './pilot-answer';

// 배운 순서로 누르기 (D1c-2, docs/허브.md 5m장). 회의실 예약 화면은 가짜: "다음 달"을 누른 만큼 달이 넘어가고 "예약"이 저장이다

type Args = Readonly<Record<string, unknown>>;
type Step = object | ((text: string) => object);

const NAMES = ['다음 달', '9일', '제목', '예약', '닫기'];

class RoomApp implements DeskClient {
  month = 1;
  title = '';
  day = '';
  booked: string[] = [];
  /** 없는 단추 · 단추를 덮은 것 */
  gone = new Set<string>();
  cover = '';
  level = 0;
  presses: string[] = [];

  async call(op: string, args: Args = {}): Promise<unknown> {
    const win = { window: 'w1', app: 'rooms', title: '회의실', front: true };
    const names = NAMES.filter((n) => !this.gone.has(n));
    switch (op) {
      case 'windows':
        return { windows: [{ ...win, rect: { x: 0, y: 0, w: 1000, h: 500 } }] };
      case 'front':
        return win;
      case 'at':
        return { ...win, name: this.cover || (NAMES[Math.floor(Number(args.x) / 100)] ?? '') };
      case 'tree':
        return {
          nodes: names.map((name) => ({
            ref: name,
            depth: 0,
            role: name === '제목' ? 'textbox' : 'button',
            name,
            enabled: true,
            focus: false,
            secure: false,
          })),
        };
      case 'act':
        return { cursor: { x: NAMES.indexOf(String(args.ref)) * 100 + 50, y: 10 } };
      case 'point':
        this.press(NAMES[Math.floor(Number(args.x) / 100)] ?? '');
        return {};
      case 'text':
        this.title += String(args.text);
        this.level += 20;
        return {};
      case 'thumb':
        return { gray: Buffer.alloc(96 * 60, this.level % 256).toString('base64') };
      case 'screen':
        return {
          type: 'image/jpeg',
          image: `s${this.level}`,
          width: 1000,
          height: 500,
          monitor: { n: 1, x: 0, y: 0, w: 1000, h: 500 },
        };
      default:
        return {};
    }
  }

  private press(name: string): void {
    this.presses.push(name);
    this.level += 20;
    if (name === '다음 달') this.month += 1;
    if (name === '9일') this.day = '9';
    if (name === '예약') this.booked.push(`${this.month}/${this.day} ${this.title}`);
  }

  close(): void {}
}

const at = (name: string) => ({ click: [NAMES.indexOf(name) * 100 + 50, 10], on: name });
const DONE = { say: '확인', do: [], done: true, stuck: null };
/** 화면을 보며 한 단계씩 (3월 9일) */
const BY_EYE: Step[] = [
  { say: '달', do: [at('다음 달'), at('다음 달')] },
  { say: '날', do: [at('9일')] },
  { say: '제목', do: [at('제목'), { type: '주간 회의' }] },
  { say: '예약', do: [at('예약')] },
  DONE,
];
const fill = (months: number, title: string) => ({
  say: '순서로',
  play: [
    ...Array(months).fill({ press: '다음 달' }),
    { press: '9일' },
    { press: '제목' },
    { type: title },
    { press: '예약', check: true },
  ],
});

function setup() {
  const path = join(mkdtempSync(join(tmpdir(), 'routine-')), 'routines-x.json');
  const book = () =>
    new NoteBook(
      new BookFile(`${path}.n`, 'notes'),
      new BookFile(`${path}.f`, 'features'),
      new RoutineBook(new BookFile(path, 'routines')),
    );
  const saved = () => {
    try {
      return JSON.parse(readFileSync(path, 'utf8')).routines as {
        steps: unknown[];
        ok: number;
        miss: number;
      }[];
    } catch {
      return [];
    }
  };
  const asked: string[] = [];
  const fly = async (answers: Step[], app = new RoomApp(), feature: string | null = '예약') => {
    const texts: string[] = [];
    const models: string[] = [];
    const left = [...answers];
    const eyes: Eyes = {
      ready: true,
      models: ['fast', 'better'],
      open: (model) => ({
        look: async (text) => {
          texts.push(text);
          models.push(model);
          const next = left.shift() ?? { do: [], stuck: '답이 없어요' };
          return JSON.stringify(typeof next === 'function' ? next(text) : next);
        },
        close: () => {},
      }),
    };
    const hand = new DesktopHand(
      app,
      async () => {},
      () => {},
      eyes,
    );
    hand.whole.notes.use(book());
    const ctx: VerbContext = {
      scriptId: 's',
      signal: new AbortController().signal,
      allows: () => true,
      site: () => true,
      ask: async (what) => asked.push(what) > 0,
    };
    const out = (await hand.verbs.do?.run(
      { goal: '회의실 예약', app: 'rooms', ...(feature ? { feature } : {}) },
      ctx,
    )) as Record<string, unknown>;
    return { out, app, texts, models };
  };
  return { fly, saved, asked };
}

test('해낸 순서를 이름으로 배우고, 친 글은 남기지 않는다', async () => {
  const { fly, saved } = setup();
  const { out, app, texts } = await fly(BY_EYE);
  assert.equal(out.done, true);
  assert.deepEqual(app.booked, ['3/9 주간 회의']);
  assert.doesNotMatch(texts[0] ?? '', /순서/);
  assert.deepEqual(saved()[0]?.steps, [
    { press: '다음 달' },
    { press: '다음 달' },
    { press: '9일' },
    { press: '제목' },
    { type: '제목' },
    { press: '예약' },
  ]);
  assert.doesNotMatch(JSON.stringify(saved()), /주간/);
  assert.deepEqual(out.presses, { all: 5, named: 5, routine: 0 });
});

test('다음에는 새 값으로 이어 누르고, 예약 앞에서 멈춰 확인한 뒤에 누른다', async () => {
  const { fly, saved } = setup();
  await fly(BY_EYE);
  let before: string[] = ['?'];
  const app = new RoomApp();
  const { out, texts } = await fly(
    [
      fill(4, '분기 보고'),
      () => {
        before = [...app.booked];
        return { say: '값이 맞음', play: 'go' };
      },
      DONE,
    ],
    app,
  );
  assert.match(
    texts[0] ?? '',
    /순서 \(예약, 전에 해낸 차례\): 1\. "다음 달" 누르기 \(그때는 2번\)/,
  );
  assert.match(texts[1] ?? '', /다음은 "예약" 누르기입니다/);
  assert.match(texts[2] ?? '', /순서를 끝까지 했습니다/);
  assert.deepEqual(before, [], '확인하기 전에는 예약하지 않는다');
  assert.deepEqual(app.booked, ['5/9 분기 보고']);
  assert.equal(out.turns, 3);
  assert.deepEqual(out.presses, { all: 7, named: 7, routine: 7 });
  assert.deepEqual([saved()[0]?.ok, saved()[0]?.miss], [1, 0]);
});

test('check를 빠뜨려도 예약 앞에서 멈춘다. 틀린 달이면 고치고, 두 번 틀리면 다시 배운다', async () => {
  const { fly, saved } = setup();
  await fly(BY_EYE);
  const wrong = { ...fill(1, '회의'), play: fill(1, '회의').play.map(({ ...s }) => s) };
  for (const s of wrong.play as { check?: boolean }[]) delete s.check;
  const fix: Step[] = [
    wrong,
    { say: '달이 틀림', do: [at('다음 달')] },
    { do: [at('예약')] },
    DONE,
  ];
  const { app } = await fly(fix);
  assert.deepEqual(app.booked, ['3/9 회의'], '틀린 달에는 예약하지 않았다');
  assert.equal(saved()[0]?.miss, 1);
  await fly(fix);
  assert.deepEqual([saved()[0]?.miss, saved()[0]?.ok], [0, 0]);
  assert.equal(saved()[0]?.steps.length, 6, '실제로 누른 순서로 다시 배웠다');
});

test('이름이 없거나 다른 것이 덮었으면 거기서 모델이 이어 한다', async () => {
  for (const block of ['gone', 'cover'] as const) {
    const { fly, saved } = setup();
    await fly(BY_EYE);
    const app = new RoomApp();
    if (block === 'gone') app.gone.add('제목');
    const cover = () => {
      app.cover = '공지 닫기';
      return fill(2, '회의');
    };
    const { out, texts } = await fly(
      [block === 'gone' ? fill(2, '회의') : cover, { do: [at('제목'), { type: 'x' }] }, DONE],
      app,
    );
    assert.match(texts[1] ?? '', /못 함: .*순서를 여기서 멈췄습니다.*play로 다시 냅니다/);
    assert.deepEqual(app.booked, []);
    assert.equal(app.title, 'x', '멈춘 뒤의 글은 치지 않는다');
    assert.equal(out.done, true);
    assert.equal(saved()[0]?.miss, 1);
  }
});

test('입력 창을 여는 "수정"에서는 멈추지 않고, 뒤에 저장이 없으면 멈춘다', () => {
  const acts = (...on: string[]) =>
    readPilot(JSON.stringify({ say: '', play: on.map((press) => ({ press })) }));
  const turn = (...on: string[]) => {
    const plan = acts(...on);
    assert.ok(plan);
    return new FlightRoutine(null, null).next(plan).length;
  };
  assert.equal(turn('목록', '수정', '확인', '수량', '저장'), 4);
  assert.equal(turn('목록', '수정', '수량', '확인'), 1);
  assert.equal(turn('목록', '저장', '확인'), 1);
  assert.equal(turn('목록', '이름', '넣기'), 2, '아는 말이 없으면 마지막 누름 앞에서');
});

test('막힌 곳을 지나면 남은 순서를 다시 낼 수 있다', async () => {
  const { fly, saved } = setup();
  await fly(BY_EYE);
  const app = new RoomApp();
  app.gone.add('제목');
  const { texts, out } = await fly(
    [
      fill(2, '회의'),
      () => {
        app.gone.delete('제목');
        return { do: [at('제목')] };
      },
      { play: [{ type: '회의' }, { press: '예약', check: true }] },
      { play: 'go' },
      DONE,
    ],
    app,
  );
  assert.match(
    texts[2] ?? '',
    /남은 것은 이번 값으로 play에 한 번에 냅니다: 글 2자 쓰기 \/ "예약" 누르기/,
  );
  assert.deepEqual(app.booked, ['3/9 회의']);
  assert.equal(out.done, true);
  assert.equal(saved()[0]?.miss, 1);
  // 직접 한 것은 남은 것에서 빠진다
  const other = new RoomApp();
  other.gone.add('9일');
  const again = await fly(
    [
      fill(2, '회의'),
      { do: [{ scroll: [50, 10, 100] }] },
      { do: [at('9일')] },
      { do: [at('제목'), { type: '회의' }] },
      { do: [at('예약')] },
      DONE,
    ],
    other,
  );
  const told = again.texts.map((t) => /한 번에 냅니다: (.*?)\./.exec(t)?.[1] ?? '');
  assert.deepEqual(told, ['', '', '', '"제목" 누르기 / 글 2자 쓰기 / "예약" 누르기', '', '']);
});

test('막혀서 모델이 바뀐 일 · 못 끝낸 일 · 기능을 고르지 않은 일에서는 배우지 않는다', async () => {
  const { fly, saved } = setup();
  const { models } = await fly([{ do: [], stuck: '모르겠어요' }, ...BY_EYE]);
  assert.equal(models[1], 'better');
  await fly(BY_EYE.slice(0, 2));
  await fly(BY_EYE, new RoomApp(), null);
  assert.deepEqual(saved(), []);
});

test('화면이 바뀌어 버린 답은 배우지 않는다', async () => {
  const { fly, saved } = setup();
  const app = new RoomApp();
  const [first, ...rest] = BY_EYE;
  await fly(
    [
      () => {
        app.level += 60;
        return first as object;
      },
      first as object,
      ...rest,
    ],
    app,
  );
  assert.equal(saved()[0]?.steps.length, 6);
});

test('play의 모양: 이름 · 글 · 키만, 하나라도 틀리면 답 전체를 읽지 않는다', () => {
  const play = (raw: unknown) => readPilot(JSON.stringify({ say: '', play: raw }))?.play;
  assert.deepEqual(play([{ press: '수정', row: '블랙' }]), [
    { kind: 'press', on: '수정', row: '블랙', check: false },
  ]);
  assert.equal(play('go'), 'go');
  assert.equal(play([]), null);
  for (const bad of ['다음', [{ click: [1, 1] }], [{ press: '' }], Array(41).fill({ press: 'a' })])
    assert.equal(play(bad), undefined);
  assert.equal(readPilot('{"do":[],"done":true,"play":"go"}')?.done, false);
});
