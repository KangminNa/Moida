import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ActingLock } from './acting-lock';
import {
  type Confirm,
  type ConfirmQuestion,
  type HandDriver,
  HandError,
  Hands,
  NO_CONFIRM,
  type Verb,
} from './hands';
import { type L2, type L2Answer, NO_L2 } from './l2';
import { type Grant, Permits } from './permits';
import type { ScriptSpec, StepSpec } from './script';
import { ScriptRun } from './script-run';

// 가짜 브라우저 손: open(read) · click(write) · send(write, 확인). 주소를 바꾸고 기대는 주소로 본다

class FakeBrowser implements HandDriver {
  readonly name = 'browser' as const;
  url = 'about:blank';
  ran: string[] = [];
  /** open이 처음 몇 번은 주소를 바꾸지 못한다 */
  failOpens = 0;
  readonly verbs = {
    open: {
      mode: 'read' as const,
      target: (a: Readonly<Record<string, unknown>>) => String(a.url),
      confirm: () => false,
      run: async (a: Readonly<Record<string, unknown>>) => {
        this.ran.push(`open ${a.url}`);
        if (this.failOpens > 0) this.failOpens -= 1;
        else this.url = String(a.url);
        return { title: 'ok' };
      },
    },
    click: {
      mode: 'write' as const,
      target: (a: Readonly<Record<string, unknown>>) => String(a.go ?? 'https://mail.example.com'),
      confirm: () => false,
      run: async (a: Readonly<Record<string, unknown>>) => {
        this.ran.push(`click ${a.ref}`);
        if (a.go) this.url = String(a.go);
        return undefined;
      },
    },
    find: {
      mode: 'read' as const,
      target: () => 'https://mail.example.com',
      confirm: () => false,
      run: async () => {
        this.ran.push('find');
        throw new HandError('not_found', '찾지 못했어요: 보내기');
      },
    },
    send: {
      mode: 'write' as const,
      target: () => 'https://mail.example.com',
      confirm: () => true,
      run: async () => {
        this.ran.push('send');
        return undefined;
      },
    },
  };
  async matches(cond: { url?: string }): Promise<boolean> {
    return cond.url === undefined || this.url.includes(cond.url);
  }
  async glance(): Promise<string> {
    return `url=${this.url}`;
  }
}

class FakeL2 implements L2 {
  readonly ready = true;
  readonly model = 'fake';
  asked: string[] = [];
  constructor(private readonly answers: L2Answer[]) {}
  async next(ask: { task: string }): Promise<L2Answer> {
    this.asked.push(ask.task);
    return this.answers.shift() ?? { steps: [], done: false, stuck: '모르겠어요' };
  }
}

const write = (target = ''): Grant => ({
  id: '0193e000-0000-7000-8000-000000000001',
  hand: 'browser',
  target,
  mode: 'write',
  localOff: false,
});

function setup(
  steps: StepSpec[],
  opts: {
    l2?: L2;
    confirm?: Confirm;
    grants?: Grant[];
    dryRun?: boolean;
    seconds?: number;
    lock?: ActingLock;
    id?: string;
    l2Turns?: number;
    preview?: boolean;
  } = {},
) {
  const browser = new FakeBrowser();
  const events: { kind: string; data: Record<string, unknown>; result?: unknown }[] = [];
  const script: ScriptSpec = {
    goal: '메일 읽기',
    scope: { hands: ['browser'], sites: ['mail.example.com'] },
    steps,
    limits: { seconds: opts.seconds ?? 10, retries: 1, l2_turns: opts.l2Turns ?? 3 },
  };
  const permits = new Permits(false, opts.grants ?? [write('example.com')]);
  const run = new ScriptRun(opts.id ?? 's1', script, opts.dryRun ?? false, {
    hands: new Hands([browser]),
    l2: opts.l2 ?? NO_L2,
    confirm: opts.confirm ?? NO_CONFIRM,
    confirmMs: 1000,
    ...(opts.lock ? { lock: opts.lock } : {}),
    permits: () => permits,
    emit: (kind, data, result) => events.push({ kind, data: { ...data }, result }),
    expectMs: 0,
    ...(opts.preview ? { preview: () => true } : {}),
  });
  const end = () => events.find((e) => e.kind === 'script.end');
  return { browser, events, run, end };
}

const open = (url: string): StepSpec => ({
  kind: 'exact',
  hand: 'browser',
  verb: 'open',
  args: { url },
  expect: { url: 'mail.example.com' },
});

test('exact 단계는 모델 없이 바로, 결과는 script.end에', async () => {
  const { run, browser, end, events } = setup([open('https://mail.example.com')]);
  assert.equal(await run.run(), 'done');
  assert.deepEqual(browser.ran, ['open https://mail.example.com']);
  assert.deepEqual(
    events.map((e) => e.kind),
    ['step.start', 'step.done', 'script.end'],
  );
  assert.deepEqual(end()?.result, { outputs: [{ title: 'ok' }] });
});

test('기대가 맞지 않으면 retries만큼 다시', async () => {
  const { run, browser } = setup([open('https://mail.example.com')]);
  browser.failOpens = 1;
  assert.equal(await run.run(), 'done');
  assert.equal(browser.ran.length, 2);
});

test('다시 해도 아니면 L2가 풀고, L2도 없으면 Moda에게 묻는다', async () => {
  const l2 = new FakeL2([
    {
      steps: [
        { hand: 'browser', verb: 'click', args: { ref: '#1', go: 'https://mail.example.com' } },
      ],
      done: true,
      stuck: null,
    },
  ]);
  const a = setup([open('https://mail.example.com')], { l2 });
  a.browser.failOpens = 5;
  assert.equal(await a.run.run(), 'done');
  assert.equal(l2.asked.length, 1);
  assert.equal(a.events.filter((e) => e.kind === 'l2.turn').length, 1);

  const b = setup([open('https://mail.example.com')]);
  b.browser.failOpens = 5;
  const done = b.run.run();
  await waitFor(() => b.run.asking);
  assert.equal(b.events.at(-1)?.kind, 'escalate');
  b.run.reply([
    {
      kind: 'exact',
      hand: 'browser',
      verb: 'click',
      args: { ref: '#2', go: 'https://mail.example.com/x' },
    },
  ]);
  assert.equal(await done, 'done');
  assert.equal(b.browser.url, 'https://mail.example.com/x');
});

test('l2_turns 0(hub_look · hub_act)이면 L2 · Moda에게 묻지 않고 손의 실패 code로 바로 끝난다', async () => {
  const l2 = new FakeL2([]);
  const { run, browser, events, end } = setup(
    [{ kind: 'exact', hand: 'browser', verb: 'find', args: {} }],
    { l2, l2Turns: 0 },
  );
  assert.equal(await run.run(), 'failed');
  assert.deepEqual(browser.ran, ['find', 'find']);
  assert.equal(l2.asked.length, 0);
  assert.equal(
    events.some((e) => e.kind === 'escalate'),
    false,
  );
  assert.match(String(end()?.data.summary), /^not_found: .*찾지 못했어요: 보내기/);
});

test('intent 단계는 L2가 명령을 내고 core가 권한을 본다', async () => {
  const l2 = new FakeL2([
    {
      steps: [{ hand: 'browser', verb: 'open', args: { url: 'https://bank.example.org' } }],
      done: true,
      stuck: null,
    },
  ]);
  const { run, browser, end } = setup([{ kind: 'intent', text: '편지함을 연다' }], { l2 });
  assert.equal(await run.run(), 'failed');
  assert.deepEqual(browser.ran, []);
  assert.match(String(end()?.data.summary), /권한이 없어요/);
});

test('보내기는 그 컴퓨터의 사람이 누를 때만, 아니면 거절로 멈춘다', async () => {
  const send: StepSpec = { kind: 'exact', hand: 'browser', verb: 'send' };
  const steps = [open('https://mail.example.com'), send];
  const no = setup(steps);
  assert.equal(await no.run.run(), 'stopped');
  assert.ok(!no.browser.ran.includes('send'));

  const asked: string[] = [];
  const yes = setup(steps, {
    confirm: {
      ask: async (q) => {
        asked.push(q.verb);
        return true;
      },
    },
  });
  assert.equal(await yes.run.run(), 'done');
  assert.deepEqual(asked, ['send']);
  assert.ok(yes.browser.ran.includes('send'));
});

test('미리 보기는 손을 대지 않고 할 일 · 권한만, read 권한이면 된다', async () => {
  const read: Grant = { ...write('example.com'), mode: 'read' };
  const { run, browser, end } = setup(
    [
      open('https://mail.example.com'),
      { kind: 'exact', hand: 'browser', verb: 'send' },
      { kind: 'intent', text: '답장' },
    ],
    { dryRun: true, grants: [read] },
  );
  assert.equal(await run.run(), 'done');
  assert.deepEqual(browser.ran, []);
  const plan = (end()?.result as { plan: Record<string, unknown>[] } | undefined)?.plan ?? [];
  assert.equal(plan.length, 3);
  assert.equal(plan[0]?.allowed, true);
  assert.equal(plan[1]?.allowed, false);
  assert.equal(plan[1]?.confirm, true);
  assert.deepEqual(plan[2], { intent: '답장' });
});

test('멈추면 물음을 기다리던 스크립트도 stopped로 끝난다', async () => {
  const { run, browser, end } = setup([open('https://mail.example.com')]);
  browser.failOpens = 5;
  const done = run.run();
  await waitFor(() => run.asking);
  run.stop('관리자가 멈췄어요');
  assert.equal(await done, 'stopped');
  assert.equal(end()?.data.summary, '관리자가 멈췄어요');
});

test('Moda의 답을 기다리는 동안에도 시간 한도가 지나면 끝난다', async () => {
  const { run, browser, end } = setup([open('https://mail.example.com')], { seconds: 0.2 });
  browser.failOpens = 5;
  const done = run.run();
  await waitFor(() => run.asking);
  assert.equal(await done, 'failed');
  assert.equal(end()?.data.summary, '시간을 넘겼어요');
  assert.equal(run.asking, false);
  // 끝난 뒤에 온 답은 아무것도 하지 않는다
  run.reply([open('https://mail.example.com')]);
  assert.equal(browser.ran.length, 2);
});

test('묻는 순간에 이미 멈춰 있으면 기다리지 않고 끝난다', async () => {
  const { run, browser, events } = setup([open('https://mail.example.com')]);
  browser.failOpens = 5;
  const done = run.run();
  // 물음이 나가는 바로 그때 멈춘다
  const push = events.push.bind(events);
  events.push = (...items) => {
    if (items[0]?.kind === 'escalate') run.stop('관리자가 멈췄어요');
    return push(...items);
  };
  assert.equal(await done, 'stopped');
});

test('시간을 넘기면 failed', async () => {
  const slow: HandDriver = {
    name: 'browser',
    verbs: {
      wait: {
        mode: 'read',
        target: () => 'mail.example.com',
        confirm: () => false,
        run: (_a, ctx) => new Promise((resolve) => ctx.signal.addEventListener('abort', resolve)),
      },
    },
    matches: async () => true,
    glance: async () => '',
  };
  const events: string[] = [];
  const run = new ScriptRun(
    's2',
    {
      goal: '기다리기',
      scope: { hands: ['browser'] },
      steps: [{ kind: 'exact', hand: 'browser', verb: 'wait' }],
      limits: { seconds: 0.05, retries: 0, l2_turns: 0 },
    },
    false,
    {
      hands: new Hands([slow]),
      l2: NO_L2,
      confirm: NO_CONFIRM,
      permits: () => new Permits(false, [write()]),
      emit: (kind, data) => events.push(`${kind}:${data.summary ?? ''}`),
    },
  );
  assert.equal(await run.run(), 'failed');
  assert.ok(events.includes('script.end:시간을 넘겼어요'));
});

async function waitFor(ok: () => boolean): Promise<void> {
  for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 5));
  assert.ok(ok(), '기다린 상태가 오지 않았어요');
}

test('확인을 기다리면 confirm.wait · confirm.done을 알리고, 시간이 지나면 unconfirmed로 끝난다 (H3c)', async () => {
  const send: StepSpec = { kind: 'exact', hand: 'browser', verb: 'send' };
  const late = setup([open('https://mail.example.com'), send], {
    confirm: { ask: async () => 'timeout' },
  });
  assert.equal(await late.run.run(), 'failed');
  const wait = late.events.find((e) => e.kind === 'confirm.wait');
  assert.equal(wait?.data.step, 1);
  assert.ok(typeof wait?.data.until === 'string');
  assert.equal(late.events.find((e) => e.kind === 'confirm.done')?.data.result, 'timeout');
  assert.equal(late.events.find((e) => e.kind === 'step.fail')?.data.code, 'unconfirmed');
  assert.match(String(late.end()?.data.summary), /자리에 없었어요/);
  assert.ok(!late.browser.ran.includes('send'));

  const no = setup([send], { confirm: { ask: async () => false } });
  assert.equal(await no.run.run(), 'stopped');
  assert.equal(no.events.find((e) => e.kind === 'confirm.done')?.data.result, 'no');
  assert.equal(no.events.find((e) => e.kind === 'step.fail')?.data.code, 'declined');
});

test('같은 동작을 4번 연달아 하려 하면 repeat로 Moda에게 묻는다. retries는 세지 않는다 (H3c)', async () => {
  const click: StepSpec = { kind: 'exact', hand: 'browser', verb: 'click', args: { ref: 'e1' } };
  const { run, events, browser } = setup([click, click, click, click]);
  const ended = run.run();
  await new Promise((r) => setTimeout(r, 20));
  const ask = events.find((e) => e.kind === 'escalate');
  assert.equal(ask?.data.step, 3);
  assert.match(String(ask?.data.question), /4번 연달아/);
  assert.equal(browser.ran.length, 3);
  run.stop();
  assert.equal(await ended, 'stopped');

  // 기대가 맞지 않아 retries로 다시 하는 것은 같은 동작이어도 막지 않는다
  const flaky = setup([open('https://mail.example.com')]);
  flaky.browser.failOpens = 1;
  assert.equal(await flaky.run.run(), 'done');
  assert.equal(flaky.browser.ran.length, 2);
});

test('손을 대는 스크립트는 줄을 서고(queued), 미리 보기와 멈춘 것은 줄에서 빠진다 (H3c)', async () => {
  const lock = new ActingLock();
  const gate: { open?: () => void } = {};
  const slow = setup([open('https://mail.example.com')], {
    lock,
    id: 'a',
    confirm: NO_CONFIRM,
  });
  // 첫 스크립트의 open을 붙잡아 둔다
  const run = slow.browser.verbs.open.run;
  slow.browser.verbs.open.run = async (a) => {
    await new Promise<void>((r) => {
      gate.open = r;
    });
    return run(a);
  };
  const first = slow.run.run();
  const second = setup([open('https://mail.example.com')], { lock, id: 'b' });
  const third = setup([open('https://mail.example.com')], { lock, id: 'c' });
  const preview = setup([open('https://mail.example.com')], { lock, id: 'd', dryRun: true });
  const secondEnd = second.run.run();
  const thirdEnd = third.run.run();
  assert.equal(await preview.run.run(), 'done', '미리 보기는 기다리지 않는다');
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(
    second.events.map((e) => [e.kind, e.data.ahead]),
    [['queued', 1]],
  );
  assert.deepEqual(
    third.events.map((e) => [e.kind, e.data.ahead]),
    [['queued', 2]],
  );
  third.run.stop();
  assert.equal(await thirdEnd, 'stopped');
  assert.equal(third.end()?.data.status, 'stopped');
  assert.deepEqual(third.browser.ran, []);
  gate.open?.();
  assert.equal(await first, 'done');
  assert.equal(await secondEnd, 'done');
  assert.equal(lock.waiting, 0);
});

test('미리 보기 모드(H4h): 읽기는 하고 쓰기는 하지 않은 채 previewed로 남긴다', async () => {
  const shown: string[] = [];
  const { run, browser, end } = setup(
    [
      { kind: 'exact', hand: 'browser', verb: 'open', args: { url: 'https://mail.example.com' } },
      { kind: 'exact', hand: 'browser', verb: 'click', args: { ref: 'e1' } },
      { kind: 'exact', hand: 'browser', verb: 'send' },
    ],
    { preview: true },
  );
  (browser.verbs.click as { show?: unknown }).show = async (a: Record<string, unknown>) =>
    shown.push(String(a.ref));
  assert.equal(await run.run(), 'done');
  assert.deepEqual(browser.ran, ['open https://mail.example.com'], '쓰기 · 보내기는 하지 않는다');
  assert.deepEqual(shown, ['e1'], '표시할 수 있는 동작은 대상을 표시한다');
  assert.deepEqual(end()?.result, {
    outputs: [{ title: 'ok' }],
    previewed: [
      { hand: 'browser', verb: 'click', target: 'https://mail.example.com' },
      { hand: 'browser', verb: 'send', target: 'https://mail.example.com' },
    ],
  });
});

test('desktop.do의 목적(aim)은 확인 창에 실리고, 보낼 글은 길어도 자르지 않는다 (G1)', async () => {
  const text = `민준에게 보내기: ${'가'.repeat(600)}`;
  const verb: Verb = {
    mode: 'write',
    target: () => 'kakaotalk',
    confirm: () => false,
    run: async (_args, ctx) => ({ ok: await ctx.ask(text) }),
  };
  const desktop: HandDriver = {
    name: 'desktop',
    verbs: { do: verb },
    matches: async () => true,
    glance: async () => '',
  };
  const asked: ConfirmQuestion[] = [];
  const events: { kind: string; data: object }[] = [];
  const go = (args: object) =>
    new ScriptRun(
      's9',
      {
        goal: '민준에게 답하기',
        scope: { hands: ['desktop'], apps: ['kakaotalk'] },
        steps: [{ kind: 'exact', hand: 'desktop', verb: 'do', args: { ...args } }],
        limits: { seconds: 10, retries: 0, l2_turns: 0 },
      },
      false,
      {
        hands: new Hands([desktop]),
        l2: NO_L2,
        confirm: {
          ask: async (q) => {
            asked.push(q);
            return true;
          },
        },
        permits: () => new Permits(false, [{ ...write(), hand: 'desktop' }]),
        emit: (kind, data) => events.push({ kind, data }),
        expectMs: 0,
      },
    ).run();
  await go({ goal: '보내기', aim: ' 어제 물어본 오류의 원인을 알리기 ' });
  await go({ goal: '보내기' });
  assert.deepEqual(
    asked.map((q) => q.aim),
    ['어제 물어본 오류의 원인을 알리기', null],
  );
  assert.equal(asked[0]?.what, text);
  const wait = events.find((e) => e.kind === 'confirm.wait')?.data as { what: string };
  assert.ok(wait.what.length <= 201, '서버에는 앞부분만');
});
