import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HandError, type VerbContext } from '../hands';
import { type DeskClient, DeskProcess } from './desk-client';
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
  windows = [{ window: '11', app: 'notepad', title: '제목 없음 - 메모장' }];
  nodes = [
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
      case 'launch':
        this.launched = true;
        this.windows.push({ window: '22', app: String(args.app), title: '새 창' });
        return {};
      case 'focus':
        this.front = String(args.window);
        return { front: true };
      case 'front':
        return this.windows.find((w) => w.window === this.front) ?? null;
      case 'cursor':
        return { ...this.cursor };
      case 'tree':
        return { nodes: this.nodes, cut: false };
      case 'act':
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
  apps = ['notepad', 'calculatorapp'],
): VerbContext {
  return {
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
  const hand = new DesktopHand(desk, async () => {});
  const run = (verb: string, args: Args = {}, c = ctx()) => {
    const v = hand.verbs[verb];
    assert.ok(v, verb);
    return v.run(args, c);
  };
  return { desk, hand, run };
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
  for (const app of [
    'cmd',
    'PowerShell',
    'chrome',
    'msedge',
    '1Password',
    'SystemSettings',
    'moida-hub',
  ])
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
  assert.deepEqual(desk.did('act').at(-1), { ref: 'd3', do: 'invoke' });

  const asked: string[] = [];
  const error = await run('press', { text: '삭제' }, ctx(false, asked)).catch((e) => e);
  assert.equal(code(error), 'declined');
  assert.deepEqual(asked, ['"삭제" 누르기']);
  assert.equal(desk.did('act').length, 1);
  assert.equal(code(await run('press', { text: '닫기' }).catch((e) => e)), 'not_found');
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
  assert.deepEqual(asked, ['Enter 누르기 (보내기일 수 있어요)']);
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
    applied: false,
    now: '12,000',
  });
  desk.setReads = ' 12000 ';
  assert.equal(await run('type', { role: 'textbox', name: '본문', text: '12000' }), undefined);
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
  assert.equal(desk.did('act').length, 1);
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
  assert.equal(DeskPolicy.riskyKey('delete'), false);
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
