import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { HandError, type VerbContext } from '../hands';
import type { DeskClient } from './desk-client';
import { DeskSeat, type SeatSide } from './desk-seat';
import { SeatChoice } from './open-seat';

interface Win {
  window: string;
  app: string;
  title: string;
  here: boolean;
  minimized: boolean;
  rect: { x: number; y: number; w: number; h: number };
}

const HOME = { x: 100, y: 100, w: 900, h: 700 };

/** 창을 실제로 옮기는 손가락 흉내 */
class Desk implements DeskClient {
  front = '9';
  ops: string[] = [];
  /** 이보다 좁아지지 않는 창 */
  minW = 0;
  refuse: string | null = null;
  windows: Win[] = ['1', '2', '9'].map((window) => ({
    window,
    app: `app${window}`,
    title: `창 ${window}`,
    here: true,
    minimized: false,
    rect: { ...HOME },
  }));

  get(window: string): Win {
    const w = this.windows.find((x) => x.window === window);
    assert.ok(w);
    return w;
  }

  async call(op: string, args: Readonly<Record<string, unknown>> = {}): Promise<unknown> {
    if (op === 'monitors')
      return {
        monitors: [
          { x: 0, y: 0, w: 1920, h: 1080, work: { x: 0, y: 0, w: 1920, h: 1040 } },
          { x: 1920, y: 0, w: 1280, h: 1024 },
        ],
      };
    if (op === 'windows')
      return { windows: this.windows.map((w) => ({ ...w, front: w.window === this.front })) };
    this.ops.push(`${op} ${String(args.window)}`);
    const w = this.get(String(args.window));
    if (op === 'focus') this.front = w.window;
    if (op === 'place') {
      if (this.refuse) throw new HandError(this.refuse as 'secure', '옮길 수 없어요');
      const was = w.rect;
      const { x, y, w: width, h } = args as unknown as Win['rect'];
      w.rect = { x, y, w: Math.max(width, this.minW), h };
      return { was, now: w.rect, minimized: w.minimized };
    }
    if (op === 'place_back') {
      const { x, y, w: width, h } = args as unknown as Win['rect'];
      w.rect = { x, y, w: width, h };
    }
    return {};
  }

  close(): void {}
}

const ctx = (answer = true, asked: string[] = []): VerbContext => ({
  site: () => true,
  scriptId: 's',
  signal: new AbortController().signal,
  allows: () => true,
  ask: async (what) => {
    asked.push(what);
    return answer;
  },
});
const is = (want: string) => (e: unknown) => e instanceof HandError && e.code === want;

function setup(side: SeatSide = 'right', holdMs = 5) {
  const desk = new Desk();
  return { desk, seat: new DeskSeat(desk, () => side, holdMs) };
}

test('Moda 자리: 묻지 않고 오른쪽으로 옮기고 끝나면 옛 자리로', async () => {
  const { desk, seat } = setup();
  const asked: string[] = [];
  await seat.bring(desk.get('1'), ctx(true, asked));
  assert.deepEqual(asked, []);
  const there = desk.get('1').rect;
  assert.ok(there.x >= 960 && there.x + there.w === 1920 && there.h > 800);
  assert.equal(desk.front, '9');
  // 이어서 쓰면 다시 옮기지 않고 쓰기 전에 위로만 올린다
  await seat.bring(desk.get('1'), ctx());
  await seat.check(desk.get('1'), ctx());
  assert.deepEqual(desk.ops, ['place 1', 'place 1']);
  seat.settle();
  await new Promise((r) => setTimeout(r, 40));
  assert.deepEqual(desk.get('1').rect, HOME);
});

test('Moda 자리: 끝난 뒤 곧 이어 쓰면 돌려놓지 않는다', async () => {
  const { desk, seat } = setup('right', 60);
  await seat.bring(desk.get('1'), ctx());
  const there = desk.get('1').rect;
  seat.settle();
  await seat.bring(desk.get('1'), ctx());
  await new Promise((r) => setTimeout(r, 120));
  assert.deepEqual(desk.get('1').rect, there);
  await seat.leaveAll();
  assert.deepEqual(desk.get('1').rect, HOME);
});

test('Moda 자리: 지금 쓰는 창은 묻고, 옮기면 키보드는 그다음 창으로', async () => {
  const { desk, seat } = setup();
  desk.front = '1';
  const asked: string[] = [];
  await assert.rejects(seat.bring(desk.get('1'), ctx(false, asked)), is('declined'));
  assert.deepEqual(asked, ['지금 쓰는 "창 1" 창을 Moda 자리로 옮기기']);
  assert.deepEqual(desk.ops, []);
  await seat.bring(desk.get('1'), ctx());
  assert.deepEqual(desk.ops, ['focus 2', 'place 1']);
});

test('Moda 자리: 사람이 그 창을 쓰면 돌려놓고, 옮기면 그대로 두고 멈춘다', async () => {
  const { desk, seat } = setup();
  await seat.bring(desk.get('1'), ctx());
  desk.front = '1';
  await assert.rejects(seat.check(desk.get('1'), ctx()), is('human_input'));
  assert.deepEqual(desk.get('1').rect, HOME);

  desk.front = '9';
  await seat.bring(desk.get('1'), ctx());
  desk.get('1').rect = { x: 300, y: 0, w: 640, h: 500 };
  await assert.rejects(seat.check(desk.get('1'), ctx()), is('human_input'));
  await seat.leaveAll();
  assert.equal(desk.get('1').rect.x, 300);
});

test('Moda 자리: 끄면 · 다른 데스크톱 · 옮길 수 없는 창은 그대로 둔다', async () => {
  const off = setup('off');
  await off.seat.bring(off.desk.get('1'), ctx());
  const { desk, seat } = setup();
  desk.get('2').here = false;
  await seat.bring(desk.get('2'), ctx());
  assert.deepEqual([...off.desk.ops, ...desk.ops], []);
  desk.refuse = 'secure';
  await seat.bring(desk.get('1'), ctx());
  await seat.check(desk.get('1'), ctx());
  await seat.leaveAll();
  assert.deepEqual(desk.ops, ['place 1']);
});

test('Moda 자리: 좁아지지 않는 창은 화면 밖으로 나가지 않게', async () => {
  const { desk, seat } = setup();
  desk.minW = 1000;
  await seat.bring(desk.get('1'), ctx());
  assert.deepEqual([desk.get('1').rect.x, desk.get('1').rect.w], [920, 1000]);
});

test('Moda 자리의 네모: 왼쪽 · 둘째 모니터 · 없으면 오른쪽 · macOS는 위아래를 비운다', () => {
  const one = { x: 0, y: 0, w: 2400, h: 1000 };
  const two = { x: 2400, y: 0, w: 1000, h: 900 };
  assert.deepEqual(DeskSeat.areaOf([one], 'left', false), { x: 0, y: 0, w: 800, h: 1000 });
  assert.deepEqual(DeskSeat.areaOf([one, two], 'second', false), two);
  assert.deepEqual(DeskSeat.areaOf([one], 'second', true), { x: 1600, y: 40, w: 800, h: 870 });
  assert.equal(DeskSeat.areaOf([], 'right', false), null);
});

test('Moda 자리 고르기: 저장하고, 바꾸면 바로 돌려놓고, 모르는 값은 버린다', async (t) => {
  const home = mkdtempSync(join(tmpdir(), 'moida-seat-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const seen: SeatSide[] = [];
  const choice = new SeatChoice(home, (v) => seen.push(v.side));
  assert.equal(choice.side, 'right');
  const desk = new Desk();
  const seat = new DeskSeat(desk, () => choice.side);
  await seat.bring(desk.get('1'), ctx());
  choice.set('up', seat);
  choice.set(null, seat);
  assert.deepEqual(seen, []);
  choice.set('off', seat);
  await seat.leaveAll();
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(desk.get('1').rect, HOME);
  assert.deepEqual(seen, ['off']);
  assert.equal(new SeatChoice(home, () => {}).side, 'off');
  writeFileSync(join(home, 'hub-seat.json'), '{망가짐');
  assert.equal(new SeatChoice(home, () => {}).side, 'right');
});

test('Moda 자리: 일하는 창의 자리를 알리고 끝나면 비운다', async () => {
  const { desk, seat } = setup('right', 60);
  const at: unknown[] = [];
  seat.moved = (r) => at.push(r);
  await seat.bring(desk.get('1'), ctx());
  assert.deepEqual(at, [desk.get('1').rect]);
  seat.settle();
  assert.equal(at.at(-1), null);
  await seat.bring(desk.get('1'), ctx());
  assert.deepEqual(at.at(-1), desk.get('1').rect);
  await seat.leaveAll();
  assert.equal(at.at(-1), null);
});
