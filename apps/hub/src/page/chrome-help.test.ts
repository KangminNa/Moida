import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DeskClient } from '../desktop/desk-client';
import { HandError } from '../hands';
import { DeskChromeHelp } from './chrome-help';
import { ALLOW_WORDS } from './chrome-words';

// 허용을 대신 누르기 (docs/허브.md 8n장): 새로 뜬 진짜 창 하나만. 실제 Chrome은 chrome-help-smoke.test.ts (CI)

interface Node {
  role: string;
  name: string;
  depth: number;
  enabled?: boolean;
  checked?: 'on' | 'off';
}

const KO = ['원격 디버깅을 허용하시겠습니까?', '허용', '설정에서 사용 중지'] as const;
const BOX = 'Allow remote debugging for this browser instance';
/** depth만 다른 같은 창: 진짜는 창 바로 아래, 흉내는 문서 안 */
const dialog = ([title, allow, off]: readonly [string, string, string], depth = 1): Node[] => [
  { role: 'dialog', name: title, depth },
  { role: 'button', name: off, depth: depth + 1 },
  { role: 'button', name: allow, depth: depth + 1 },
];

/** 화면 손가락의 대역: Chrome 창 여럿과 사람이 쓰던 메모장 */
class Desk implements DeskClient {
  readonly calls: string[] = [];
  front = 'note';
  /** 설정 화면이 열려 있다 */
  page = false;
  box: Node = { role: 'checkbox', name: BOX, depth: 3, checked: 'off', enabled: true };
  trees: Record<string, Node[]> = { w1: [] };
  /** 묻는 창이 제 창으로 뜬 것이면 그 제목 (Windows) */
  titles: Record<string, string> = {};
  hidden = false;
  /** 설정이 실제로 켜져 있다 */
  on = false;
  /** 상자가 값을 주지 않는다 (macOS의 Chrome) */
  mute = false;
  onKeys: (keys: string) => void = () => {};
  onText: () => void = () => {};

  /** 그 창에만 보내는 누르기를 받지 않는다 */
  covered = false;
  async call(op: string, args: Readonly<Record<string, unknown>> = {}): Promise<unknown> {
    const window = String(args.window ?? '');
    if (op === 'front')
      return {
        window: this.front,
        app: this.front === 'note' ? 'notes' : 'chrome',
        title: this.titles[this.front] ?? 'Example - Chrome',
      };
    if (op === 'windows')
      return {
        windows: Object.keys(this.trees).map((w) => ({
          window: w,
          app: 'chrome',
          title: this.titles[w] ?? 'Example - Chrome',
          here: !this.hidden,
        })),
      };
    if (op === 'tabs') return { tabs: [] };
    if (op === 'url') return this.page ? { inner: true } : { url: 'https://a.example/' };
    if (op === 'tree') {
      const extra = this.page ? [{ role: 'document', name: 'Inspect', depth: 2 }, this.box] : [];
      const all = [
        { role: 'window', name: 'Chrome', depth: 0 },
        ...(this.trees[window] ?? []),
        ...extra,
      ];
      return { nodes: all.map((n, i) => ({ enabled: true, ...n, ref: `${window}-${i}` })) };
    }
    if (op === 'focus') {
      this.calls.push(`focus ${window}`);
      this.front = window;
      return { front: true };
    }
    if (op === 'text') {
      this.calls.push(`text ${String(args.text)}`);
      this.onText();
    }
    if (op === 'keys') {
      const keys = String(args.keys);
      this.calls.push(keys);
      if (keys === 'enter') this.page = true;
      if (keys === 'ctrl+w') this.page = false;
      this.onKeys(keys);
    }
    if (op === 'act') {
      const [w = '', at] = String(args.ref).split('-');
      const { nodes } = (await this.call('tree', { window: w })) as { nodes: Node[] };
      const name = nodes[Number(at)]?.name ?? '';
      if (this.covered && args.quiet) throw new HandError('needs_front', '가려졌어요');
      this.calls.push(`press ${name}`);
      if (name === BOX) {
        this.on = !this.on;
        this.box = { ...this.box, checked: this.mute ? undefined : this.on ? 'on' : 'off' };
      } else this.trees[w] = [];
    }
    return {};
  }
  close(): void {}
}

const help = (desk: Desk, tick: () => void = () => {}) =>
  new DeskChromeHelp(
    desk,
    { address: async () => (desk.on ? 'ws://door' : null) },
    false,
    async () => tick(),
  );

test('새로 뜬 허용 창만 누르고, 사람이 쓰던 창을 돌려준다', async () => {
  const desk = new Desk();
  const allow = await help(desk).ready();
  assert.ok(allow);
  desk.trees.w1 = dialog(KO);
  desk.front = 'w1';
  assert.equal(await allow(() => !desk.calls.includes('press 허용')), true);
  assert.deepEqual(desk.calls, ['press 허용', 'focus note']);
});

test('허용 창에만 보내는 누르기가 막히면 접근성 동작으로 누른다', async () => {
  const desk = new Desk();
  desk.covered = true;
  const allow = await help(desk).ready();
  assert.ok(allow);
  desk.trees.w1 = dialog(KO);
  assert.equal(await allow(() => !desk.calls.includes('press 허용')), true);
  assert.equal(desk.calls.filter((c) => c === 'press 허용').length, 1);
});

test('Windows처럼 창 하나가 제 창과 Chrome 창 안에 함께 보여도 하나로 센다. 제 창이 둘이면 누르지 않는다', async () => {
  for (const count of [1, 2]) {
    const desk = new Desk();
    const allow = await help(desk).ready();
    desk.trees = { w1: dialog(KO), d1: dialog(KO), ...(count === 2 ? { d2: dialog(KO) } : {}) };
    desk.titles = { d1: KO[0], d2: KO[0] };
    assert.equal(await allow?.(() => !desk.calls.includes('press 허용')), count === 1);
    assert.equal(desk.calls.filter((c) => c === 'press 허용').length, count === 1 ? 1 : 0);
  }
});

test('페이지가 흉내 낸 창 · 글이 다른 창 · 둘이 뜬 창은 누르지 않는다', async () => {
  const fake: Node[] = [{ role: 'document', name: '이벤트', depth: 1 }, ...dialog(KO, 2)];
  const cases: Record<string, Node[]>[] = [
    { w1: fake },
    { w1: dialog([KO[0], '허용', '취소']) },
    { w1: dialog(['알림을 허용할까요?', KO[1], KO[2]]) },
    { w1: dialog(KO).map((n) => ({ ...n, enabled: false })) },
    { w1: dialog(KO), w2: dialog(KO) },
  ];
  for (const trees of cases) {
    const desk = new Desk();
    const allow = await help(desk).ready();
    desk.trees = trees;
    assert.equal(await allow?.(() => true), false);
    assert.deepEqual(desk.calls, []);
  }
});

test('청하기 전에 이미 떠 있던 창은 누구의 것인지 몰라 맡지 않는다', async () => {
  const desk = new Desk();
  desk.trees.w1 = dialog(KO);
  assert.equal(await help(desk).ready(), null);
});

test('묻는 창의 글은 어느 언어에서도 허용과 끄기가 다르다', () => {
  assert.ok(ALLOW_WORDS.length >= 50);
  for (const [title, allow, off] of ALLOW_WORDS) {
    assert.ok(title && allow && off);
    assert.notEqual(allow, off);
  }
});

test('Chrome 설정: 새 탭에 열어 켜고 닫은 뒤 쓰던 창으로. 이미 맞으면 누르지 않는다', async () => {
  const desk = new Desk();
  assert.equal(await help(desk).setting(true), 'done');
  const [open, close] = [
    ['focus w1', 'ctrl+t', 'text chrome://inspect/#remote-debugging', 'enter'],
    ['ctrl+w', 'focus note'],
  ];
  assert.deepEqual(desk.calls, [...open, `press ${BOX}`, ...close]);
  desk.calls.length = 0;
  assert.equal(await help(desk).setting(true), 'done');
  assert.deepEqual(desk.calls, [...open, ...close]);
});

test('상자가 켜졌는지 알려 주지 않으면 연결할 주소가 열렸는지로 알고 한 번만 누른다', async () => {
  const desk = new Desk();
  desk.mute = true;
  desk.box = { ...desk.box, checked: undefined };
  for (const on of [true, false]) {
    desk.calls.length = 0;
    assert.equal(await help(desk).setting(on), 'done');
    assert.equal(desk.on, on);
    assert.equal(desk.calls.filter((c) => c === `press ${BOX}`).length, 1);
  }
});

test('회사 정책으로 막혔으면 켜지 않고, 창이 없으면 아무것도 열지 않는다', async () => {
  const desk = new Desk();
  desk.box = { ...desk.box, enabled: false };
  assert.equal(await help(desk).setting(true), 'failed');
  assert.ok(!desk.calls.includes(`press ${BOX}`));
  assert.equal(desk.page, false);
  const none = new Desk();
  none.hidden = true;
  assert.equal(await help(none).setting(true), 'none');
  assert.deepEqual(none.calls, []);
});

test('그 사이 사람이 다른 창으로 갔으면 주소를 치지 않는다', async () => {
  const desk = new Desk();
  desk.onKeys = (keys) => {
    if (keys === 'ctrl+t') desk.front = 'note';
  };
  assert.equal(await help(desk).setting(true), 'failed');
  assert.deepEqual(desk.calls, ['focus w1', 'ctrl+t']);
});

test('주소를 칠 때 뜬 추천 목록이 앞이면 이어서 친다. 제목이 있거나 다른 창의 것이면 멈춘다', async () => {
  const hints: Node[] = [{ role: 'document', name: 'Omnibox Popup', depth: 1 }];
  const cases: { title: string; trees: Record<string, Node[]>; end: string }[] = [
    { title: '', trees: { pop: hints, w1: [] }, end: 'done' },
    { title: 'Omnibox Popup - Chrome', trees: { pop: hints, w1: [] }, end: 'failed' },
    { title: '', trees: { pop: hints, w2: [], w1: [] }, end: 'failed' },
    { title: '', trees: { pop: dialog(KO), w1: [] }, end: 'failed' },
  ];
  for (const { title, trees, end } of cases) {
    const desk = new Desk();
    desk.onText = () => {
      desk.trees = trees;
      desk.titles = { pop: title };
      desk.front = 'pop';
    };
    desk.onKeys = (keys) => {
      if (keys === 'enter') desk.front = 'w1';
    };
    assert.equal(await help(desk).setting(true), end);
    assert.equal(desk.calls.includes('enter'), end === 'done');
  }
});
