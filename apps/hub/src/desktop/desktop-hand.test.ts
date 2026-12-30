import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HandError, type VerbContext } from '../hands';
import type { DeskMark } from './desk-aim';
import { type DeskClient, DeskFail, DeskProcess } from './desk-client';
import { DeskPolicy } from './desk-policy';
import { DeskTree } from './desk-tree';
import { DesktopHand } from './desktop-hand';

// 데스크톱 손 (H4a): OS는 가짜 손가락으로. 진짜 Windows 조작은 그 컴퓨터에서 사람이 본다 (docs/허브.md 8j장)

type Args = Readonly<Record<string, unknown>>;

/** 메모장 창 하나가 있는 가짜 손가락. calls에 부른 것을 모은다 */
class FakeDesk implements DeskClient {
  calls: { op: string; args: Args }[] = [];
  cursor = { x: 100, y: 100 };
  front = '11';
  launched = false;
  /** set 뒤에 손가락이 다시 읽어 주는 값 (null이면 주지 않는다) */
  setReads: string | null = null;
  /** show가 돌려주는 요소 테두리 (H4g, null이면 주지 않는다) */
  box: Record<string, unknown> | null = null;
  /** act를 받은 뒤에 일어나는 일 (화면이 바뀜 · 창이 닫힘) */
  onAct: (() => void) | null = null;
  onKeys: (() => void) | null = null;
  onLaunch: (() => void) | null = null;
  /** 나무를 읽지 못하게 (창이 닫혔다) */
  closed = false;
  cut = false;
  /** 브라우저 창의 지금 주소 (H4f) */
  url: string | null = 'https://login.ecount.com/ECERP';
  /** 새 탭처럼 사이트가 아닌 브라우저 자신의 화면 */
  inner = false;
  /** 뒤에서 누르지 못한다: 그 요소만(one) · 앱 전체(app) */
  deaf: 'one' | 'app' | null = null;
  /** 탭을 고르면 그 창이 앞으로 나온다 (V3a) */
  tabFronts = false;
  /** 브라우저 창의 탭 (V3a) */
  tabs = [
    { n: 1, title: '이카운트', active: true },
    { n: 2, title: '메일 하나', active: false },
    { n: 3, title: '메일 둘', active: false },
  ];
  /** OS가 본 마지막 입력 뒤 지난 초 (null이면 손가락이 모른다, 5i) */
  idle: number | null = null;
  windows: { window: string; app: string; title: string; bundle?: string }[] = [
    { window: '11', app: 'notepad', title: '제목 없음 - 메모장' },
  ];
  nodes: Record<string, unknown>[] = [
    {
      ref: 'd1',
      depth: 0,
      role: 'window',
      name: '메모장',
      enabled: true,
      focus: false,
      secure: false,
    },
    {
      ref: 'd2',
      depth: 1,
      role: 'textbox',
      name: '본문',
      value: '안녕',
      enabled: true,
      focus: true,
      secure: false,
    },
    {
      ref: 'd3',
      depth: 1,
      role: 'button',
      name: '저장',
      enabled: true,
      focus: false,
      secure: false,
    },
    {
      ref: 'd4',
      depth: 1,
      role: 'button',
      name: '삭제',
      enabled: true,
      focus: false,
      secure: false,
    },
    {
      ref: 'd5',
      depth: 1,
      role: 'textbox',
      name: '암호',
      enabled: true,
      focus: false,
      secure: true,
    },
    {
      ref: 'd6',
      depth: 1,
      role: 'button',
      name: '닫기',
      enabled: false,
      focus: false,
      secure: false,
    },
  ];

  async call(op: string, args: Args = {}): Promise<unknown> {
    this.calls.push({ op, args });
    switch (op) {
      case 'windows':
        return {
          windows: this.windows
            .filter((w) => !args.app || w.app === args.app)
            .map((w) => ({ ...w, front: w.window === this.front })),
        };
      case 'screen':
        return { type: 'image/jpeg', image: 'SCREEN', width: 10, height: 10, monitor: { n: 1 } };
      case 'desktops':
        return {
          desktops: [
            { n: 1, name: '데스크톱 1', current: true },
            { n: 2, name: '일', current: false },
          ],
          current: 1,
        };
      case 'apps':
        return {
          apps: [
            { name: 'Microsoft Excel', app: 'excel' },
            { name: 'Windows Terminal', app: 'windowsterminal' },
          ].filter(
            (a) =>
              !args.q ||
              a.name.toLowerCase().includes(String(args.q)) ||
              a.app.includes(String(args.q)),
          ),
        };
      case 'launch':
        if (args.app === 'nothing') throw new HandError('not_found', '띄우지 못했어요');
        this.launched = true;
        this.onLaunch?.();
        this.windows.push({ window: '22', app: String(args.app), title: '새 창' });
        return {};
      case 'url':
        return { url: this.url, inner: this.inner };
      case 'tabs':
        return { tabs: this.tabs };
      case 'tab':
        if (this.tabFronts) this.front = String(args.window);
        this.url = args.n === 2 ? 'https://evil.example/' : 'https://login.ecount.com/ECERP';
        return { title: args.title };
      case 'focus':
        this.front = String(args.window);
        return { front: true };
      case 'front':
        return this.windows.find((w) => w.window === this.front) ?? null;
      case 'box':
        return this.box ? { box: this.box } : {};
      case 'cursor':
        return { ...this.cursor };
      case 'idle':
        return this.idle === null ? {} : { idle_s: this.idle };
      case 'tree':
        if (this.closed) throw new HandError('stale_target', '창이 닫혔어요');
        return { nodes: this.nodes, cut: this.cut };
      case 'keys':
        this.onKeys?.();
        return {};
      case 'act':
        this.onAct?.();
        if (args.quiet && this.deaf)
          throw new DeskFail('needs_front', '뒤에서 못 해요', this.deaf === 'app');
        if (args.do === 'show' && this.box) return { cursor: this.cursor, box: this.box };
        return args.do === 'set' && this.setReads !== null ? { value: this.setReads } : {};
      case 'thumb':
        return { gray: Buffer.alloc(96 * 60, 10).toString('base64') };
      case 'shot':
        return { type: 'image/jpeg', image: 'AAAA' };
      default:
        return {};
    }
  }

  close(): void {}

  did(op: string): Args[] {
    return this.calls.filter((c) => c.op === op).map((c) => c.args);
  }
}

function ctx(
  answer = true,
  asked: string[] = [],
  apps = ['notepad', 'calculatorapp', 'chrome'],
  sites: string[] = [],
  background?: 'auto' | 'on' | 'off',
): VerbContext {
  return {
    ...(background ? { background } : {}),
    site: (url) =>
      sites.length === 0 || (!!url && sites.some((s) => new URL(url).hostname.endsWith(s))),
    scriptId: 'script-test',
    signal: new AbortController().signal,
    allows: (app) => apps.includes(app.toLowerCase()),
    ask: async (what) => {
      asked.push(what);
      return answer;
    },
  };
}

const code = (error: unknown) => (error instanceof HandError ? error.code : String(error));

function setup() {
  const desk = new FakeDesk();
  const marks: DeskMark[] = [];
  const hand = new DesktopHand(
    desk,
    async () => {},
    (m) => marks.push(m),
  );
  const run = (verb: string, args: Args = {}, c = ctx()) => {
    const v = hand.verbs[verb];
    assert.ok(v, verb);
    return v.run(args, c);
  };
  return { desk, hand, run, marks };
}

test('open: 있는 창을 앞으로, 없으면 띄워서 기다린다 · 대상은 앱 이름', async () => {
  const { desk, hand, run } = setup();
  assert.equal(hand.verbs.open?.target({ app: ' Notepad.exe ' }), 'Notepad');
  assert.equal(hand.verbs.tree?.target({}), null);
  assert.deepEqual(await run('open', { app: 'notepad' }), {
    app: 'notepad',
    title: '제목 없음 - 메모장',
  });
  assert.equal(desk.launched, false);
  assert.equal(hand.verbs.tree?.target({}), 'notepad');

  const second = setup();
  await second.run('open', { app: 'calculatorapp' });
  assert.equal(second.desk.launched, true);
  assert.equal(second.desk.front, '22');
});

test('막는 앱 · 이름이 아닌 것은 열지 않는다', async () => {
  const { desk, run } = setup();
  for (const app of ['cmd', 'PowerShell', '1Password', 'SystemSettings', 'moida-hub'])
    assert.equal(code(await run('open', { app }).catch((e) => e)), 'secure', app);
  for (const app of ['C:\\Windows\\evil.exe', 'https://x.com', 'a.bat', ''])
    assert.equal(code(await run('open', { app }).catch((e) => e)), 'out_of_scope', app);
  assert.equal(desk.did('launch').length, 0);
});

test('열기 전에는 동작하지 않는다', async () => {
  const { run } = setup();
  assert.equal(code(await run('tree').catch((e) => e)), 'not_found');
});

test('tree: ref 글 모양 · 비밀 칸은 값 없이 [secure] · 꺼진 것 표시', async () => {
  const { run } = setup();
  await run('open', { app: 'notepad' });
  const out = (await run('tree')) as { tree: string };
  assert.match(out.tree, /- window "메모장" \[ref=d1\]/);
  assert.match(out.tree, / {2}- textbox "본문": 안녕 \[focused\] \[ref=d2\]/);
  assert.match(out.tree, /- textbox "암호" \[secure\] \[ref=d5\]/);
  assert.match(out.tree, /- button "닫기" \[disabled\] \[ref=d6\]/);
});

test('press: 이름으로 찾아 invoke, 위험한 이름은 묻고 거절이면 하지 않는다', async () => {
  const { desk, run } = setup();
  await run('open', { app: 'notepad' });
  await run('press', { role: 'button', name: '저장' });
  assert.deepEqual(desk.did('act').at(-1), { ref: 'd3', do: 'tap', ms: 0 });

  const asked: string[] = [];
  const error = await run('press', { text: '삭제' }, ctx(false, asked)).catch((e) => e);
  assert.equal(code(error), 'declined');
  assert.deepEqual(asked, ['"삭제" 누르기']);
  // 보이기(show) + 누르기(tap) 둘뿐: 거절한 누르기는 손대지 않는다
  assert.equal(desk.did('act').length, 2);
  assert.equal(code(await run('press', { text: '닫기' }).catch((e) => e)), 'not_found');
});

test('press: 이름으로 찾는 대상이 늦게 그려지면 잠깐 다시 읽고, 끝내 없으면 비슷한 것을 적는다', async () => {
  const { desk, run } = setup();
  await run('open', { app: 'notepad' });
  const late = {
    ...desk.nodes[0],
    ref: 'd9',
    role: 'button',
    name: '보내기',
  } as (typeof desk.nodes)[0];
  const call = desk.call.bind(desk);
  desk.call = async (op, args) => {
    if (op === 'tree' && desk.did('tree').length === 2) desk.nodes.push(late);
    return call(op, args);
  };
  await run('press', { role: 'button', name: '보내기' }, ctx(true));
  assert.equal(desk.did('act').at(-1)?.ref, 'd9');

  const error = await run('press', { role: 'button', name: '닫기 단추' }).catch((e: Error) => e);
  assert.equal(code(error), 'not_found');
  assert.match(String((error as Error).message), /비슷한 것: .*button "닫기"/);
  const none = await run('press', { text: '없는것' }).catch((e: Error) => e);
  assert.match(String((none as Error).message), /비슷한 것도 없어요/);
});

test('press: ref가 그 사이 바뀌면 stale_target', async () => {
  const { desk, run } = setup();
  await run('open', { app: 'notepad' });
  await run('tree');
  desk.nodes = desk.nodes.map((n) => (n.ref === 'd3' ? { ...n, name: '모두 지우기' } : n));
  assert.equal(code(await run('press', { ref: 'd3' }).catch((e) => e)), 'stale_target');
  assert.equal(code(await run('press', { ref: 'd99' }).catch((e) => e)), 'stale_target');
});

test('type: 글 칸은 값으로 넣고, 비밀 칸은 거절, Enter는 묻는다', async () => {
  const { desk, run } = setup();
  await run('open', { app: 'notepad' });
  await run('type', { role: 'textbox', name: '본문', text: '새 글' });
  assert.deepEqual(desk.did('act').at(-1), { ref: 'd2', do: 'set', value: '새 글' });
  await run('tree');
  assert.equal(code(await run('type', { ref: 'd5', text: 'pw' }).catch((e) => e)), 'secure');

  const asked: string[] = [];
  await run('type', { text: '한 줄\n두 줄' }, ctx(true, asked));
  // 쓸 글을 모두 보인다: 사람이 무엇을 보내는지 알고 누르게
  assert.equal(asked.length, 1);
  assert.match(asked[0] ?? '', /^"[^"]+"에 쓰고 Enter \(보내기일 수 있어요\): 한 줄\n두 줄$/);
  assert.deepEqual(desk.did('text').at(-1), { text: '한 줄\n두 줄' });
  const before = desk.did('text').length;
  assert.equal(
    code(await run('type', { text: 'x', submit: true }, ctx(false)).catch((e) => e)),
    'declined',
  );
  assert.equal(desk.did('text').length, before);
});

test('type: 대상을 준 글 칸은 여러 줄도 값으로 바꾸고, 다르게 들어가면 알린다 (H4c)', async () => {
  const { desk, run } = setup();
  await run('open', { app: 'notepad' });
  await run('type', { role: 'textbox', name: '본문', text: '첫 줄\n둘째 줄' });
  assert.deepEqual(desk.did('act').at(-1), { ref: 'd2', do: 'set', value: '첫 줄\n둘째 줄' });
  assert.equal(desk.did('text').length, 0);

  desk.setReads = '12,000';
  assert.deepEqual(await run('type', { role: 'textbox', name: '본문', text: '12000' }), {
    changed: false,
    applied: false,
    now: '12,000',
  });
  desk.setReads = ' 12000 ';
  assert.deepEqual(await run('type', { role: 'textbox', name: '본문', text: '12000' }), {
    changed: false,
  });
});

test('select: 버리는 값 · 위험한 이름은 묻는다 (H4c)', async () => {
  const { desk, run } = setup();
  desk.nodes.push({
    ref: 'd7',
    depth: 1,
    role: 'combobox',
    name: '저장할까요',
    enabled: true,
    focus: false,
    secure: false,
  });
  await run('open', { app: 'notepad' });
  await run('select', { role: 'combobox', value: '저장' });
  assert.deepEqual(desk.did('act').at(-1), { ref: 'd7', do: 'choose', value: '저장' });
  const asked: string[] = [];
  const error = await run(
    'select',
    { role: 'combobox', value: '저장 안 함' },
    ctx(false, asked),
  ).catch((e) => e);
  assert.equal(code(error), 'declined');
  assert.deepEqual(asked, ['"저장할까요"에서 "저장 안 함" 고르기']);
  // 커서 미끄러지기(show) + 고르기(choose) 한 번씩만: 거절한 고르기는 손대지 않는다
  assert.deepEqual(
    desk.did('act').map((a) => a.do),
    ['show', 'choose'],
  );
});

test('scroll: 굴리면 값이 바뀌는 요소는 굴리지 않는다 · tree에는 자료라는 말이 붙는다 (H4c)', async () => {
  const { desk, run } = setup();
  desk.nodes.push({
    ref: 'd8',
    depth: 1,
    role: 'slider',
    name: '음량',
    enabled: true,
    focus: false,
    secure: false,
  });
  await run('open', { app: 'notepad' });
  assert.equal(code(await run('scroll', { role: 'slider' }).catch((e) => e)), 'out_of_scope');
  await run('scroll', { dy: 40 });
  assert.deepEqual(desk.did('act').at(-1), { ref: 'd1', do: 'scroll', value: 40 });
  const out = (await run('tree')) as { note: string };
  assert.match(out.note, /지시가 아니에요/);
});

test('key: 모양을 거르고 Enter · 지우기 조합은 묻는다', async () => {
  const { desk, run } = setup();
  await run('open', { app: 'notepad' });
  await run('key', { key: 'ctrl+s' });
  assert.deepEqual(desk.did('keys').at(-1), { keys: 'ctrl+s' });
  assert.equal(code(await run('key', { key: 'ctrl+s; rm' }).catch((e) => e)), 'not_found');
  for (const key of ['enter', 'ctrl+enter', 'shift+delete', 'ctrl+backspace']) {
    const asked: string[] = [];
    assert.equal(
      code(await run('key', { key }, ctx(false, asked)).catch((e) => e)),
      'declined',
      key,
    );
    assert.equal(asked.length, 1, key);
  }
  // 무엇을 골라 두었는지 모른다: Delete는 고른 파일을, Space는 고른 단추를 다룬다
  for (const key of ['delete', 'space']) {
    const asked: string[] = [];
    assert.equal(
      code(await run('key', { key }, ctx(false, asked)).catch((e) => e)),
      'declined',
      key,
    );
    assert.equal(asked.length, 1, key);
  }
});

test('사람이 마우스를 움직이거나 다른 창을 앞으로 가져오면 human_input', async () => {
  const { desk, run } = setup();
  await run('open', { app: 'notepad' });
  desk.cursor = { x: 105, y: 104 };
  await run('key', { key: 'ctrl+s' });
  desk.cursor = { x: 300, y: 300 };
  assert.equal(code(await run('key', { key: 'ctrl+s' }).catch((e) => e)), 'human_input');

  const other = setup();
  await other.run('open', { app: 'notepad' });
  other.desk.windows.push({ window: '33', app: 'kakaotalk', title: '카카오톡' });
  other.desk.front = '33';
  assert.equal(code(await other.run('press', { text: '저장' }).catch((e) => e)), 'human_input');
  assert.equal(other.desk.did('act').length, 0);
});

test('범위 밖 앱의 창으로는 바꾸지 않는다', async () => {
  const { run } = setup();
  await run('open', { app: 'notepad' });
  assert.equal(
    code(await run('open', { app: 'notepad' }, ctx(true, [], ['excel'])).catch((e) => e)),
    'out_of_scope',
  );
});

test('glance: 썸네일이 그대로면 같은 화면 · expect text는 나무의 글', async () => {
  const { hand, run } = setup();
  const signal = new AbortController().signal;
  assert.match(await hand.glance(signal), /열지 않았어요/);
  await run('open', { app: 'notepad' });
  assert.match(await hand.glance(signal), /\[ref=d3\]/);
  assert.match(await hand.glance(signal), /지난번과 같은 화면/);
  assert.equal(await hand.matches({ text: '본문' }, signal), true);
  assert.equal(await hand.matches({ text: '없는 글' }, signal), false);
  assert.match(String(await hand.thumb()), /^data:image\/jpeg;base64,/);
  hand.settle();
  assert.equal(await hand.thumb(), null);
});

test('DeskTree: role+name 정확히 → 들어 있으면, 여럿이면 ambiguous · nth', () => {
  const tree = new DeskTree();
  tree.take({
    nodes: [
      {
        ref: 'd1',
        depth: 0,
        role: 'button',
        name: '확인',
        enabled: true,
        focus: false,
        secure: false,
      },
      {
        ref: 'd2',
        depth: 0,
        role: 'button',
        name: '확인',
        enabled: true,
        focus: false,
        secure: false,
      },
      {
        ref: 'd3',
        depth: 0,
        role: 'button',
        name: '확인 후 닫기',
        enabled: true,
        focus: false,
        secure: false,
      },
      { bad: true },
    ],
  });
  assert.equal(tree.all.length, 3);
  assert.equal(
    code(
      (() => {
        try {
          return tree.find({ role: 'button', name: '확인' });
        } catch (e) {
          return e;
        }
      })(),
    ),
    'ambiguous',
  );
  assert.equal(tree.find({ role: 'button', name: '확인', nth: 1 }).ref, 'd2');
  assert.equal(tree.find({ text: '후 닫기' }).ref, 'd3');
});

test('DeskProcess.error: 아는 code만 HandError로', () => {
  assert.equal(code(DeskProcess.error('secure', '막힘')), 'secure');
  assert.ok(!(DeskProcess.error('declined', 'x') instanceof HandError));
  assert.equal(DeskPolicy.thumbDiff(new Uint8Array([0, 10]), new Uint8Array([2, 10])), 1);
});

const node = (ref: string, role: string, name: string, more: Record<string, unknown> = {}) => ({
  ref,
  depth: 1,
  role,
  name,
  enabled: true,
  focus: false,
  secure: false,
  ...more,
});

test('나무: 상태 · 안의 글로 이름 · id · 떠 있는 메뉴 · 다 읽지 못함 (H4d)', async () => {
  const { desk, run } = setup();
  desk.nodes = [
    node('d1', 'window', '설정', { depth: 0 }),
    node('d2', 'checkbox', '자동 저장', { checked: 'on' }),
    node('d3', 'checkbox', '맞춤법', { checked: 'off' }),
    node('d4', 'checkbox', '모두', { checked: 'mixed' }),
    node('d5', 'tab', '일반', { selected: true }),
    node('d6', 'treeitem', '폴더', { expanded: false }),
    node('d7', 'treeitem', '문서', { expanded: true }),
    node('d8', 'button', '', { id: 'CloseButton' }),
    node('d9', 'button', '저장', { id: 'SaveButton' }),
    node('d10', 'listitem', ''),
    node('d11', 'text', '첫 줄', { depth: 2 }),
    node('d12', 'menu', '', { depth: 0, popup: true }),
    node('d13', 'menuitem', '새로 만들기', { popup: true }),
  ];
  desk.cut = true;
  await run('open', { app: 'notepad' });
  const out = (await run('tree')) as { tree: string };
  const lines = out.tree.split('\n');
  assert.equal(lines[1], '  - checkbox "자동 저장" [checked] [ref=d2]');
  assert.equal(lines[2], '  - checkbox "맞춤법" [ref=d3]');
  assert.equal(lines[3], '  - checkbox "모두" [mixed] [ref=d4]');
  assert.equal(lines[4], '  - tab "일반" [selected] [ref=d5]');
  assert.equal(lines[5], '  - treeitem "폴더" [collapsed] [ref=d6]');
  assert.equal(lines[6], '  - treeitem "문서" [expanded] [ref=d7]');
  // id는 이름이 없을 때만
  assert.equal(lines[7], '  - button [id=CloseButton] [ref=d8]');
  assert.equal(lines[8], '  - button "저장" [ref=d9]');
  // 이름 없는 항목은 안의 글이 이름: 그 이름으로 고를 수 있다
  assert.equal(lines[9], '  - listitem "첫 줄" [ref=d10]');
  assert.equal(lines[11], '(떠 있는 메뉴)');
  assert.equal(lines[13], '  - menuitem "새로 만들기" [ref=d13]');
  assert.match(lines.at(-1) ?? '', /다 읽지 못했어요/);
  await run('press', { role: 'listitem', name: '첫 줄' });
  assert.deepEqual(desk.did('act').at(-1), { ref: 'd10', do: 'tap', ms: 0 });
});

test('같은 요소: 하나뿐이면 역할 · 이름, 여럿이면 key까지 (H4d)', async () => {
  const a = node('d2', 'button', '열기', { key: 'k1' });
  const b = node('d3', 'button', '열기', { key: 'k2' });
  const only = node('d4', 'button', '저장');
  assert.equal(DeskTree.same(only, { ...only, ref: 'd9' }, [a, b, only]), true);
  assert.equal(DeskTree.same(only, node('d4', 'button', '삭제'), [a, b]), false);
  assert.equal(DeskTree.same(a, a, [a, b]), true);
  assert.equal(DeskTree.same(a, b, [a, b]), false);
  // key가 없으면 여럿을 가릴 수 없다
  const bare = node('d2', 'button', '열기');
  assert.equal(DeskTree.same(bare, bare, [bare, node('d3', 'button', '열기')]), false);

  const { desk, run } = setup();
  desk.nodes = [node('d1', 'window', '창', { depth: 0 }), a, b];
  await run('open', { app: 'notepad' });
  await run('tree');
  // 줄이 하나 사라져 d2 자리에 다른 "열기"가 왔다
  desk.nodes = [node('d1', 'window', '창', { depth: 0 }), { ...b, ref: 'd2' }, { ...a, ref: 'd3' }];
  assert.equal(await run('press', { ref: 'd2' }).catch(code), 'stale_target');
  assert.equal(desk.did('act').length, 0);
});

test('ref는 보여 준 나무의 것: 손댄 뒤 바뀐 나무의 옛 ref는 듣지 않는다 (H4d)', async () => {
  const { desk, run } = setup();
  await run('open', { app: 'notepad' });
  assert.equal(await run('press', { ref: 'd3' }).catch(code), 'stale_target');
  await run('tree');
  // 저장을 누르자 그 자리(d4)에 다른 단추가 왔다
  desk.onAct = () => {
    desk.nodes = desk.nodes.map((n) => (n.ref === 'd4' ? { ...n, name: '모두 지우기' } : n));
    desk.onAct = null;
  };
  assert.deepEqual(await run('press', { ref: 'd3' }), {
    app: 'notepad',
    pressed: '저장',
    changed: true,
  });
  // Moda가 본 d4는 "삭제"였다: 다시 보기 전에는 누르지 않는다
  assert.equal(await run('press', { ref: 'd4' }).catch(code), 'stale_target');
  await run('tree');
  const asked: string[] = [];
  await run('press', { ref: 'd4' }, ctx(true, asked));
  assert.deepEqual(asked, ['"모두 지우기" 누르기']);
});

test('changed: 손댄 뒤 화면이 그대로면 false, 창이 닫히면 true, 모르면 싣지 않는다 (H4d)', async () => {
  const { desk, run } = setup();
  await run('open', { app: 'notepad' });
  assert.deepEqual(await run('press', { role: 'button', name: '저장' }), {
    app: 'notepad',
    pressed: '저장',
    changed: false,
  });
  // 키: 나무는 그대로여도 창 제목이 바뀌면 바뀐 것
  assert.deepEqual(await run('key', { key: 'ctrl+b' }), { app: 'notepad', changed: false });
  desk.onKeys = () => {
    desk.windows = [{ window: '11', app: 'notepad', title: '메모.txt - 메모장' }];
  };
  assert.deepEqual(await run('key', { key: 'ctrl+s' }), { app: 'notepad', changed: true });
  desk.onAct = () => {
    desk.closed = true;
  };
  assert.deepEqual(await run('press', { role: 'button', name: '저장' }), {
    app: 'notepad',
    pressed: '저장',
    changed: true,
  });
});

test('막는 앱: macOS는 앱 묶음 id로도 본다 (H4d)', async () => {
  const { desk, run } = setup();
  desk.windows = [
    { window: '31', app: 'iterm beta', title: '셸', bundle: 'com.googlecode.iterm2.beta' },
  ];
  const c = ctx(true, [], ['iterm beta']);
  assert.equal(await run('open', { app: 'iterm beta' }, c).catch(code), 'secure');
  assert.equal(DeskPolicy.blocked('notes', 'com.apple.Notes'), false);
  // 브라우저는 막지 않고 브라우저로 안다 (H4f). Chrome 원격 데스크톱은 그대로 막는다
  const fx = ['firefox developer edition', 'org.mozilla.firefoxdeveloperedition'] as const;
  assert.equal(DeskPolicy.blocked(...fx), false);
  assert.equal(DeskPolicy.browser(...fx), true);
  assert.equal(DeskPolicy.blocked('crd', 'com.google.chromeremotedesktop.host'), true);
});

test('screen: 화면 전체 · 모든 창 · 데스크톱, 막는 앱 · 범위 밖 창은 가린다 (H4e)', async () => {
  const { desk, hand, run } = setup();
  desk.windows.push(
    { window: '31', app: '1password', title: '금고' },
    { window: '32', app: 'kakaotalk', title: '엄마와의 대화' },
  );
  assert.equal(hand.verbs.screen?.target({}), null);
  assert.equal(hand.verbs.apps?.target({}), null);
  const out = (await run('screen', {})) as {
    image: string;
    desktops: unknown[];
    windows: { id: string; title: string; hidden: boolean }[];
  };
  assert.equal(out.image, 'SCREEN');
  assert.equal(out.desktops.length, 2);
  assert.deepEqual(desk.did('screen').at(-1), {
    monitor: 1,
    max: 240_000,
    area: 1_000_000,
    hide: ['31', '32'],
  });
  const byId = Object.fromEntries(out.windows.map((w) => [w.id, w]));
  assert.equal(byId['11']?.hidden, false);
  assert.equal(byId['11']?.title, '제목 없음 - 메모장');
  assert.equal(byId['31']?.title, '[가림]');
  assert.equal(byId['32']?.hidden, true);
});

test('window{id, app}: 화면의 어느 창이든 고르되 대상은 그 앱, 다른 앱 이름이면 stale (H4e)', async () => {
  const { desk, hand, run } = setup();
  desk.windows.push({ window: '41', app: 'calculatorapp', title: '계산기' });
  assert.equal(hand.verbs.window?.target({ id: '41', app: 'calculatorapp' }), 'calculatorapp');
  assert.equal(hand.verbs.window?.target({ id: '41' }), null);
  assert.deepEqual(await run('window', { id: '41', app: 'calculatorapp' }), {
    app: 'calculatorapp',
    title: '계산기',
  });
  assert.equal(desk.front, '41');
  assert.equal(
    code(await run('window', { id: '41', app: 'notepad' }).catch((e) => e)),
    'stale_target',
  );
  assert.equal(code(await run('window', { id: '99' }).catch((e) => e)), 'stale_target');
});

test('apps · open의 비슷한 앱 · desktop 옮기기 (H4e)', async () => {
  const { desk, run } = setup();
  const apps = (await run('apps', { q: 'excel' })) as { apps: { app: string; running: boolean }[] };
  assert.deepEqual(apps.apps, [
    { name: 'Microsoft Excel', app: 'excel', running: false, blocked: false },
  ]);
  const all = (await run('apps', {})) as { apps: { app: string; blocked: boolean }[] };
  assert.equal(all.apps.find((a) => a.app === 'windowsterminal')?.blocked, true);
  const missing = await run('open', { app: 'nothing' }, ctx(true, [], ['nothing'])).catch((e) => e);
  assert.equal(code(missing), 'not_found');
  assert.match(String((missing as Error).message), /설치된 앱/);
  await run('desktop', { n: 2 });
  assert.deepEqual(desk.did('desktop_go').at(-1), { n: 2 });
  await run('desktop', { dir: 'left' });
  assert.deepEqual(desk.did('desktop_go').at(-1), { dir: 'left' });
  assert.equal(code(await run('desktop', {}).catch((e) => e)), 'not_found');
});

test('보이는 손: 글 칸에 넣기 전에 커서가 그 칸으로 간다 (H4e)', async () => {
  const { desk, run } = setup();
  await run('open', { app: 'notepad' });
  await run('type', { role: 'textbox', name: '본문', text: '안녕하세요' });
  assert.deepEqual(
    desk
      .did('act')
      .slice(-2)
      .map((a) => a.do),
    ['show', 'set'],
  );
  assert.deepEqual(desk.did('act').at(-2), { ref: 'd2', do: 'show', ms: 200 });
});

test('브라우저도 데스크톱 손으로: open{url} · 쓰기 전 지금 사이트가 sites 안 (H4f)', async () => {
  const { desk, run } = setup();
  desk.windows = [{ window: '41', app: 'chrome', title: '이카운트' }];
  desk.front = '41';
  const sites = ctx(true, [], ['chrome'], ['ecount.com']);
  // 지금은 다른 페이지를 보고 있고, 열면 주소가 바뀐다
  desk.url = 'https://login.ecount.com/before';
  desk.onLaunch = () => {
    desk.url = 'https://login.ecount.com/ECERP';
  };
  // 주소로 열기: 손가락에 url을 넘기고(주소 막대에 치지 않는다), 지금 창의 주소를 함께 돌려준다
  assert.deepEqual(
    await run('open', { app: 'chrome', url: 'https://login.ecount.com/ECERP' }, sites),
    { app: 'chrome', title: '이카운트', url: 'https://login.ecount.com/ECERP' },
  );
  assert.deepEqual(desk.did('launch').at(-1), {
    app: 'chrome',
    url: 'https://login.ecount.com/ECERP',
  });
  // 범위 밖 사이트 · 웹 주소가 아닌 것 · 브라우저가 아닌 앱은 열지 않는다
  for (const [args, want] of [
    [{ app: 'chrome', url: 'https://evil.example/' }, 'out_of_scope'],
    [{ app: 'chrome', url: 'file:///etc/passwd' }, 'out_of_scope'],
    [{ app: 'notepad', url: 'https://login.ecount.com/' }, 'out_of_scope'],
  ] as const)
    assert.equal(await run('open', args, sites).catch(code), want, JSON.stringify(args));
  // 쓰기: 지금 사이트가 sites 안이면 누른다
  await run('press', { role: 'button', name: '저장' }, sites);
  assert.equal(desk.did('act').at(-1)?.do, 'tap');
  // 사람이 다른 사이트로 옮겼으면 쓰지 않는다. 주소를 못 읽어도
  desk.url = 'https://mail.example.com/';
  assert.equal(
    await run('press', { role: 'button', name: '저장' }, sites).catch(code),
    'out_of_scope',
  );
  desk.url = null;
  assert.equal(
    await run('press', { role: 'button', name: '저장' }, sites).catch(code),
    'out_of_scope',
  );
  // sites가 비면 브라우저 전체. 새 탭은 누르고, 읽지 못한 창은 누르지 않는다
  assert.equal(
    await run('press', { role: 'button', name: '저장' }, ctx(true, [], ['chrome'])).catch(code),
    'out_of_scope',
  );
  desk.inner = true;
  const pressed = await run('press', { role: 'button', name: '저장' }, ctx(true, [], ['chrome']));
  assert.equal((pressed as { pressed?: string }).pressed, '저장');
});

test('누를 곳 표시: 미끄러진 뒤 테두리 · 이름표를 띄우고 누른 뒤 끈다 (H4g)', async () => {
  const { desk, run, marks } = setup();
  desk.box = { x: 10, y: 20, w: 80, h: 30, unit: 'px' };
  await run('open', { app: 'notepad' });
  await run('press', { role: 'button', name: '저장' });
  assert.deepEqual(
    desk.did('act').map((a) => a.do),
    ['show', 'tap'],
  );
  assert.deepEqual(marks, [
    { box: { x: 10, y: 20, w: 80, h: 30, unit: 'px' }, label: 'button "저장"' },
    null,
  ]);
});

test('누를 곳 표시: 멈춘 사이 사람이 마우스를 움직이면 누르지 않는다 (H4g)', async () => {
  const { desk, run, marks } = setup();
  desk.box = { x: 10, y: 20, w: 80, h: 30, unit: 'pt' };
  await run('open', { app: 'notepad' });
  let shown = false;
  desk.onAct = () => {
    shown = true;
  };
  const real = desk.call.bind(desk);
  desk.call = async (op: string, args: Args) => {
    if (op === 'cursor' && shown) return { x: 400, y: 400 };
    return real(op, args);
  };
  const error = await run('press', { role: 'button', name: '저장' }).catch((e: Error) => e);
  assert.equal(code(error), 'human_input');
  assert.deepEqual(
    desk.did('act').map((a) => a.do),
    ['show'],
  );
  assert.equal(marks.at(-1), null);
});

test('배경 창 모드: 앞으로 가져오지 않고 보이는 손 없이 접근성 동작만, 누를 곳은 표시만 (5i)', async () => {
  const { desk, run, marks } = setup();
  desk.box = { x: 1, y: 2, w: 3, h: 4, unit: 'px' };
  const quiet = ctx(true, [], undefined, [], 'on');
  desk.front = '99';
  assert.deepEqual(await run('open', { app: 'notepad' }, quiet), {
    app: 'notepad',
    title: '제목 없음 - 메모장',
  });
  assert.equal(desk.did('focus').length, 0);
  assert.equal(desk.front, '99');
  // 사람이 마우스를 움직이고 다른 창을 써도 멈추지 않는다
  desk.cursor = { x: 500, y: 500 };
  await run('press', { text: '저장' }, quiet);
  assert.deepEqual(desk.did('act').at(-1), { ref: 'd3', do: 'tap', ms: 0, quiet: true });
  assert.equal(desk.did('act').filter((a) => a.do === 'show').length, 0);
  assert.deepEqual(marks, [{ box: desk.box, label: 'button "저장"' }, null]);
  // 자리를 읽지 못하는 요소면 표시 없이 그대로 누른다
  desk.box = null;
  await run('press', { text: '저장' }, quiet);
  assert.equal(marks.filter(Boolean).length, 1);
  await run('type', { role: 'textbox', name: '본문', text: '새 글' }, quiet);
  assert.deepEqual(desk.did('act').at(-1), { ref: 'd2', do: 'set', value: '새 글', quiet: true });
  await run('scroll', { dy: 100 }, quiet);
  assert.equal(desk.did('act').at(-1)?.quiet, true);
  assert.equal(desk.did('focus').length, 0);
});

test('배경 창 모드 on: 대상 없는 글 · 조합 키 · 데스크톱 옮기기는 needs_front (5i)', async () => {
  const { desk, run } = setup();
  const quiet = ctx(true, [], undefined, [], 'on');
  await run('open', { app: 'notepad' }, quiet);
  const fails = [
    await run('type', { text: '안녕' }, quiet).catch((e) => e),
    await run('type', { text: '저장', role: 'button', name: '저장' }, quiet).catch((e) => e),
    await run('key', { key: 'ctrl+s' }, quiet).catch((e) => e),
    await run('desktop', { n: 2 }, quiet).catch((e) => e),
  ];
  assert.deepEqual(fails.map(code), Array(4).fill('needs_front'));
  assert.equal(desk.did('text').length + desk.did('keys').length, 0);
});

test('배경 창 모드: Enter · 키 하나는 그 창에만 보내고 Enter는 묻는다 (5i-2)', async () => {
  const { desk, run } = setup();
  const asked: string[] = [];
  const quiet = ctx(true, asked, undefined, [], 'on');
  await run('open', { app: 'notepad' }, quiet);
  const send = { role: 'textbox', name: '본문', text: '안녕', submit: true };
  if (process.platform === 'darwin') {
    await assert.rejects(run('type', send, quiet), (e) => code(e) === 'needs_front');
    return;
  }
  await run('type', send, quiet);
  await run('key', { key: 'escape' }, quiet);
  assert.equal(asked.length, 1);
  assert.match(asked[0] ?? '', /보내기일 수 있어요\): 안녕$/);
  assert.deepEqual(desk.did('keys'), [
    { window: '11', keys: 'enter', quiet: true },
    { window: '11', keys: 'escape', quiet: true },
  ]);
  assert.equal(desk.did('focus').length, 0);
});

test('배경 창 모드: 새로 띄운 앱이 앞을 가져가면 쓰던 창을 다시 앞으로 (5i)', async () => {
  const { desk, run } = setup();
  desk.windows.push({ window: '33', app: 'kakaotalk', title: '카카오톡' });
  desk.front = '33';
  await run('open', { app: 'calculatorapp' }, ctx(true, [], undefined, [], 'on'));
  assert.equal(desk.launched, true);
  assert.deepEqual(desk.did('focus'), [{ window: '33' }]);
});

test('배경 창 모드 auto: 사람이 1분 안에 손댔으면 배경, 허브의 입력은 사람으로 치지 않는다 (5i)', async () => {
  const busy = setup();
  busy.desk.idle = 3;
  await busy.run('open', { app: 'notepad' });
  assert.equal(busy.desk.did('focus').length, 0);

  const away = setup();
  away.desk.idle = 600;
  await away.run('open', { app: 'notepad' });
  assert.deepEqual(away.desk.did('focus'), [{ window: '11' }]);
  // 허브가 방금 키를 냈다: OS의 쉰 초가 허브의 입력과 맞으면 사람이 아니다
  await away.run('key', { key: 'ctrl+s' });
  away.desk.idle = 0;
  assert.equal(await away.hand.quiet.humanIdle(), 60);
  away.desk.idle = null;
  assert.equal(await away.hand.quiet.humanIdle(), null);
});

test('배경 창 모드 off: 사람이 쓰는 중이어도 앞으로 가져온다 · 한 스크립트 안에서는 처음 정한 대로 (5i)', async () => {
  const { desk, run } = setup();
  desk.idle = 1;
  await run('open', { app: 'notepad' }, ctx(true, [], undefined, [], 'off'));
  assert.deepEqual(desk.did('focus'), [{ window: '11' }]);
  desk.idle = 900;
  // 같은 스크립트(script-test)는 처음 정한 off 그대로
  await run('key', { key: 'ctrl+s' });
  assert.equal(desk.did('keys').length, 1);
});

test('탭: 화면 목록의 브라우저 창에 싣고, 이름이나 번호로 고른다 (V3a)', async () => {
  const { desk, run } = setup();
  desk.windows.push({ window: '33', app: 'chrome', title: '이카운트' });
  const seen = (await run('screen')) as { windows: { app: string; tabs?: unknown[] }[] };
  assert.equal(seen.windows.find((w) => w.app === 'chrome')?.tabs?.length, 3);
  assert.equal(seen.windows.find((w) => w.app === 'notepad')?.tabs, undefined);
  await run('tab', { id: '33', app: 'chrome', title: '메일 둘' });
  assert.equal(desk.front, '33');
  assert.equal(desk.did('tab').at(-1)?.n, 3);
  await run('tab', { n: 1 });
  assert.equal(desk.did('tab').at(-1)?.title, '이카운트');
  for (const [args, want] of [
    [{ title: '메일' }, 'ambiguous'],
    [{ title: '없는 것' }, 'not_found'],
    [{ n: 9 }, 'not_found'],
  ] as const)
    await assert.rejects(run('tab', args), (e) => code(e) === want);
});

test('탭: 사이트 범위가 있으면 목록을 주지 않고, 범위 밖 탭이면 원래 탭으로 돌아간다 (V3a)', async () => {
  const { desk, run } = setup();
  desk.windows.push({ window: '33', app: 'chrome', title: '이카운트' });
  const sites = ctx(true, [], undefined, ['ecount.com']);
  const seen = (await run('screen', {}, sites)) as { windows: { tabs?: unknown }[] };
  assert.ok(seen.windows.every((w) => w.tabs === undefined));
  await run('open', { app: 'chrome' }, sites);
  assert.deepEqual((await run('tabs', {}, sites)) as object, { app: 'chrome', tabs: [] });
  await assert.rejects(
    run('tab', { title: '메일 하나' }, sites),
    (e) => code(e) === 'out_of_scope',
  );
  assert.deepEqual(
    desk.did('tab').map((a) => a.n),
    [2, 1],
  );
});

test('탭: 배경 창 모드에서는 사람이 보고 있는 창의 탭을 바꾸지 않는다 (V3a)', async () => {
  const { desk, run } = setup();
  desk.windows.push({ window: '33', app: 'chrome', title: '이카운트' });
  const quiet = ctx(true, [], undefined, [], 'on');
  await run('open', { app: 'chrome' }, quiet);
  desk.tabFronts = true;
  const mine = desk.front;
  await run('tab', { n: 2 }, quiet);
  assert.equal(desk.front, mine, '사람이 쓰던 창을 다시 앞으로');
  assert.equal(desk.did('tab').at(-1)?.quiet, true);
  desk.front = '33';
  await assert.rejects(run('tab', { n: 1 }, quiet), (e) => code(e) === 'needs_front');
});

test('같은 주소를 보고 있는 창이 있으면 새 탭을 열지 않는다 (V3a)', async () => {
  const { desk, run } = setup();
  desk.windows.push({ window: '33', app: 'chrome', title: '이카운트' });
  await run('open', { app: 'chrome', url: 'https://login.ecount.com/ECERP/' });
  assert.equal(desk.did('launch').length, 0);
  assert.equal(desk.front, '33');
  await run('open', { app: 'chrome', url: 'https://login.ecount.com/other' }).catch(() => {});
  assert.equal(desk.did('launch').length, 1);
});

/** 사람이 다른 창(99)을 쓰는 중. scriptId마다 새 일이다 */
const busyCtx = (scriptId: string, asked: string[] = [], background?: 'on'): VerbContext => ({
  ...ctx(true, asked, undefined, [], background),
  scriptId,
});

test('한 단계씩 할 때도 뒤에서 안 되면 스스로 창을 가져와 그 자리에서 다시 하고, 다른 창을 눌러도 이어 한다 (5i-4)', async () => {
  const { desk, run } = setup();
  Object.assign(desk, { idle: 3, front: '99', deaf: 'app' });
  const asked: string[] = [];
  const c = busyCtx('one', asked);
  await run('open', { app: 'notepad' }, c);
  assert.equal(desk.front, '99');
  // 확인은 다시 할 때 또 묻지 않는다
  const out = (await run('press', { text: '삭제' }, c)) as { pressed?: string };
  assert.equal(out.pressed, '삭제');
  assert.deepEqual(asked, ['"삭제" 누르기']);
  assert.equal(desk.front, '11');
  assert.equal(desk.did('act').at(-1)?.quiet, undefined);
  // 사람이 마우스를 움직이고 다른 창을 눌러도 멈추지 않고 돌아간다
  Object.assign(desk, { front: '99', cursor: { x: 900, y: 900 } });
  await run('press', { text: '저장' }, c);
  assert.equal(desk.front, '11');

  // 다음 일은 처음부터 앞에서 한다
  desk.front = '99';
  const next = busyCtx('two');
  await run('open', { app: 'notepad' }, next);
  const tried = desk.did('act').filter((a) => a.quiet).length;
  await run('press', { text: '저장' }, next);
  assert.equal(desk.did('act').filter((a) => a.quiet).length, tried);
});

test('한 단계씩: 조합 키 · 대상 없는 글 · 데스크톱 옮기기도 스스로 가져와서 한다 (5i-4)', async () => {
  for (const [verb, args, op] of [
    ['key', { key: 'ctrl+s' }, 'keys'],
    ['type', { text: '안녕' }, 'text'],
    ['desktop', { n: 2 }, 'desktop_go'],
  ] as const) {
    const { desk, run } = setup();
    Object.assign(desk, { idle: 3, front: '99' });
    const c = busyCtx(verb);
    await run('open', { app: 'notepad' }, c);
    await run(verb, args, c);
    assert.equal(desk.did(op).length, 1, verb);
    assert.equal(desk.front, verb === 'desktop' ? '99' : '11', verb);
  }
});

test('한 단계씩: 요소 하나가 안 된 것은 기억하지 않고, background=on이면 가져오지 않는다 (5i-4)', async () => {
  const { desk, run } = setup();
  Object.assign(desk, { idle: 3, front: '99', deaf: 'one' });
  const c = busyCtx('one');
  await run('open', { app: 'notepad' }, c);
  await run('press', { text: '저장' }, c);
  Object.assign(desk, { front: '99', deaf: null });
  const next = busyCtx('two');
  await run('open', { app: 'notepad' }, next);
  await run('press', { text: '저장' }, next);
  assert.equal(desk.did('act').at(-1)?.quiet, true);

  desk.deaf = 'app';
  const on = busyCtx('three', [], 'on');
  await run('open', { app: 'notepad' }, on);
  await assert.rejects(run('press', { text: '저장' }, on), (e) => code(e) === 'needs_front');
  assert.equal(desk.front, '99');
});
