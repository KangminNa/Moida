import assert from 'node:assert/strict';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { AppBridge } from './app-bridge';
import type { AppCommands } from './app-commands';
import type { HubStatus } from './hub-status';

const STATUS: HubStatus = {
  name: '회사 노트북',
  connected: true,
  hubId: '0193e000-0000-7000-8000-0000000000cc',
  paused: false,
  running: 0,
  refused: null,
  waits: [],
  shares: [],
  asks: [],
  hands: ['browser'],
  grants: [
    {
      id: '0193e000-0000-7000-8000-0000000000a1',
      hand: 'browser',
      target: 'groupware.corp.com',
      mode: 'write',
      localOff: false,
    },
  ],
};

function commands(log: string[]): AppCommands {
  return {
    pause: (p) => log.push(`pause:${p}`),
    grantOff: (id) => log.push(`grantOff:${id}`),
    grantAnswer: (id, ok) => log.push(`grantAnswer:${id}:${ok}`),
    stop: (id) => log.push(`stop:${id}`),
    watch: (open) => log.push(`watch:${open}`),
    quit: () => log.push('quit'),
    login: (site) => log.push(`login:${site}`),
    logout: () => log.push('logout'),
    procStop: (id) => log.push(`procStop:${id}`),
    undo: (id) => log.push(`undo:${id}`),
    osPermAsk: () => log.push('osPermAsk'),
    osPermReset: () => log.push('osPermReset'),
    osPermOpen: (pane) => log.push(`osPermOpen:${pane}`),
    sessionsScan: () => log.push('sessionsScan'),
    sessionsImport: () => log.push('sessionsImport'),
    sessionsAuto: (on, from, tools) =>
      log.push(`sessionsAuto:${on}:${from}:${tools?.join('+') ?? '-'}`),
    skipLook: () => log.push('skipLook'),
    skipFolder: (path, on) => log.push(`skipFolder:${path}:${on}`),
    claudeLogin: (token) => log.push(`claudeLogin:${token}`),
    setup: (step) => log.push(`setup:${JSON.stringify(step)}`),
    share: (tools) => log.push(`share:${tools.join('+')}`),
    handoff: (tools) => log.push(`handoff:${tools.join('+')}`),
    mask: (on) => log.push(`mask:${on}`),
    direct: (on) => log.push(`direct:${on}`),
    overlapOk: (id) => log.push(`overlapOk:${id}`),
    page: (on) => log.push(`page:${on}`),
    seat: (side: string | null) => log.push(`seat ${side}`),
    sheetOff: (id) => log.push(`sheetOff:${id}`),
    labelOff: (id) => log.push(`labelOff:${id}`),
    mapOff: (id) => log.push(`mapOff:${id}`),
    siteApiOff: (id) => log.push(`siteApiOff:${id}`),
    siteFlow: (id, on) => log.push(`siteFlow:${id}:${on}`),
    shareMark: (at) => log.push(`shareMark:${Object.values(at).join(':')}`),
    ask: (text, redirect, { photos }) =>
      log.push(`ask:${text}${redirect ? ':redirect' : ''}${photos.length ? `:${photos}` : ''}`),
    photo: (p) => log.push(`photo:${p.do}:${p.id}`),
    askNew: () => log.push('askNew'),
    halt: (reason) => log.push(`halt:${reason}`),
    preview: (on) => log.push(`preview:${on}`),
    web: (chatId) => log.push(chatId ? `web:${chatId}` : 'web'),
    works: (open) => log.push(`works:${open}`),
    job: (press) => log.push(`job:${JSON.stringify(press)}`),
    github: (press) => log.push(`github:${JSON.stringify(press)}`),
    todo: (press) => log.push(`todo:${JSON.stringify(press)}`),
    held: (press) => log.push(`held:${press.do}:${press.id}`),
    auto: (press) => log.push(`auto:${JSON.stringify(press)}`),
    startup: (on) => log.push(`startup:${on}`),
    connect: (press) => log.push(`connect:${JSON.stringify(press)}`),
    walk: (press) => log.push(`walk:${JSON.stringify(press)}`),
    teach: (press) => log.push(`teach:${JSON.stringify(press)}`),
    workStop: (chatId) => log.push(`workStop:${chatId}`),
    answer: (id, send, text) => log.push(`answer:${id}:${send}:${text}`),
    watchOff: (id) => log.push(`watchOff:${id}`),
    buddyHide: () => log.push('buddyHide'),
    buddyPrefs: (c) => log.push(`buddyPrefs:${JSON.stringify(c)}`),
  };
}

const read = (lines: string[]) => lines.map((l) => JSON.parse(l) as Record<string, unknown>);

test('새로 붙은 화면은 마지막 상태부터 받는다', () => {
  const bridge = new AppBridge({ web: (id) => `https://moida.test/admin/hubs?hub=${id}` });
  bridge.status(STATUS);
  bridge.today([]);
  bridge.ready({ desktop: false, l2: 'server' });
  const got: string[] = [];
  bridge.attach((l) => got.push(l));
  const msgs = read(got);
  const status = msgs.find((m) => m.type === 'status');
  assert.equal(status?.name, '회사 노트북');
  assert.equal(status?.web, `https://moida.test/admin/hubs?hub=${STATUS.hubId}`);
  assert.deepEqual(status?.hands, [{ hand: 'browser', on: true }]);
  const grants = msgs.find((m) => m.type === 'grants')?.grants;
  assert.ok(Array.isArray(grants) && grants.length === 1);
  assert.ok(msgs.some((m) => m.type === 'today'));
  const ready = msgs.find((m) => m.type === 'ready');
  assert.deepEqual([ready?.desktop, ready?.l2], [false, 'server']);
});

test('화면이 보낸 명령을 고른 모양만 받는다', () => {
  const bridge = new AppBridge();
  const log: string[] = [];
  const c = commands(log);
  bridge.receive('{"type":"pause","paused":true}', c);
  bridge.receive('{"type":"grantOff","grantId":"g1"}', c);
  bridge.receive('{"type":"stop","scriptId":"s1"}', c);
  bridge.receive('{"type":"watch","open":false}', c);
  bridge.receive('{"type":"pause","paused":"yes"}', c);
  bridge.receive('{"type":"stop"}', c);
  bridge.receive('not json', c);
  bridge.receive('null', c);
  bridge.receive('{"type":"quit"}', c);
  assert.deepEqual(log.splice(0), ['pause:true', 'grantOff:g1', 'stop:s1', 'watch:false', 'quit']);
  // 답장 지켜보기 (V5b)
  bridge.receive('{"type":"answer","id":"d1","ok":true,"text":"네"}', c);
  bridge.receive('{"type":"answer","id":"d1","ok":false}', c);
  bridge.receive('{"type":"answer","id":"d1"}', c);
  bridge.receive(JSON.stringify({ type: 'answer', id: 'd1', ok: true, text: 'a'.repeat(1001) }), c);
  bridge.receive('{"type":"watchOff","id":"w1"}', c);
  bridge.receive('{"type":"watchOff"}', c);
  assert.deepEqual(log, ['answer:d1:true:네', 'answer:d1:false:null', 'watchOff:w1']);
});

test('로그인: 서버 주소는 http(s) · 300자까지만, 상태는 새 화면에도', () => {
  const bridge = new AppBridge();
  const log: string[] = [];
  const c = commands(log);
  bridge.receive('{"type":"login","site":"https://moida.test"}', c);
  bridge.receive('{"type":"login","site":"file:///etc/passwd"}', c);
  bridge.receive('{"type":"login","site":"javascript:alert(1)"}', c);
  bridge.receive(JSON.stringify({ type: 'login', site: `https://${'a'.repeat(300)}.test` }), c);
  bridge.receive('{"type":"login"}', c);
  bridge.receive('{"type":"logout"}', c);
  bridge.receive('{"type":"osPermAsk"}', c);
  bridge.receive('{"type":"osPermReset"}', c);
  bridge.receive('{"type":"osPermOpen","pane":"screen"}', c);
  bridge.receive('{"type":"osPermOpen","pane":"/etc"}', c);
  bridge.receive('{"type":"sessionsScan"}', c);
  bridge.receive('{"type":"sessionsImport"}', c);
  bridge.receive('{"type":"sessionsAuto","on":true,"from":"now"}', c);
  bridge.receive('{"type":"sessionsAuto","on":true,"tools":["codex","cursor"]}', c);
  bridge.receive('{"type":"sessionsAuto","on":false,"from":"later"}', c);
  bridge.receive('{"type":"sessionsAuto"}', c);
  bridge.receive('{"type":"skipLook"}', c);
  bridge.receive('{"type":"skipFolder","path":"/a","on":true}', c);
  bridge.receive('{"type":"skipFolder","path":"/a"}', c);
  bridge.receive('{"type":"claudeLogin","token":"t"}', c);
  bridge.receive('{"type":"claudeLogin","token":null}', c);
  bridge.receive('{"type":"claudeLogin"}', c);
  bridge.receive('{"type":"share","tools":["claude_code","cursor"]}', c);
  bridge.receive('{"type":"share","tools":[]}', c);
  bridge.receive('{"type":"mask","on":true}', c);
  bridge.receive('{"type":"mask"}', c);
  bridge.receive('{"type":"page","on":true}', c);
  bridge.receive('{"type":"page"}', c);
  bridge.receive('{"type":"sheetOff","id":"r1"}', c);
  bridge.receive('{"type":"sheetOff"}', c);
  bridge.receive('{"type":"labelOff","id":"l1"}', c);
  bridge.receive('{"type":"labelOff"}', c);
  bridge.receive('{"type":"mapOff","id":"erp.example"}', c);
  bridge.receive('{"type":"mapOff"}', c);
  bridge.receive('{"type":"siteApiOff","id":"s1"}', c);
  bridge.receive('{"type":"siteApiOff"}', c);
  bridge.receive('{"type":"siteFlow","id":"f1","on":false}', c);
  bridge.receive('{"type":"siteFlow","id":"f1","on":null}', c);
  bridge.receive('{"type":"siteFlow","on":true}', c);
  bridge.receive('{"type":"share"}', c);
  const at = { type: 'shareMark', planId: 'p1', sessionId: 's1', n: 2, mark: 'withhold' };
  bridge.receive(JSON.stringify(at), c);
  bridge.receive(JSON.stringify({ ...at, mark: 'undo' }), c);
  bridge.receive(JSON.stringify({ ...at, n: 0 }), c);
  bridge.receive('{"type":"ask","text":"이 폴더 정리해줘"}', c);
  bridge.receive('{"type":"ask","text":""}', c);
  bridge.receive('{"type":"ask"}', c);
  bridge.receive('{"type":"ask","text":"표만 먼저","redirect":true}', c);
  bridge.receive('{"type":"askNew"}', c);
  bridge.receive('{"type":"halt"}', c);
  bridge.receive('{"type":"halt","reason":"tray"}', c);
  bridge.receive('{"type":"preview","on":true}', c);
  bridge.receive('{"type":"preview","on":"yes"}', c);
  bridge.receive('{"type":"web"}', c);
  bridge.receive('{"type":"works","open":true}', c);
  bridge.receive('{"type":"workStop","chatId":"나쁜 값"}', c);
  bridge.receive('{"type":"workStop","chatId":"0193e000-0000-7000-8000-0000000000a1"}', c);
  const card = { type: 'todo', id: '0193e000-0000-7000-8000-0000000000a1', version: 2 };
  for (const bad of [{}, { do: 'delete' }, { do: 'finish', version: 0 }, { do: 'drop', id: 'x' }])
    bridge.receive(JSON.stringify({ ...card, ...bad }), c);
  bridge.receive(JSON.stringify({ ...card, do: 'start', folder: ' /code/shop ' }), c);
  const { id } = card;
  bridge.receive(JSON.stringify({ type: 'held', do: 'send', id }), c);
  bridge.receive(JSON.stringify({ type: 'held', do: 'delete', id }), c);
  bridge.receive(JSON.stringify({ type: 'held', do: 'send', id: 'x' }), c);
  bridge.receive(JSON.stringify({ type: 'auto', do: 'off', id, version: 3 }), c);
  bridge.receive(JSON.stringify({ type: 'auto', do: 'remove', id, version: 3 }), c);
  bridge.receive(JSON.stringify({ type: 'auto', do: 'run', id }), c);
  bridge.receive('{"type":"startup","on":true}', c);
  bridge.receive('{"type":"startup"}', c);
  assert.deepEqual(log, [
    'login:https://moida.test',
    'logout',
    'osPermAsk',
    'osPermReset',
    'osPermOpen:screen',
    'sessionsScan',
    'sessionsImport',
    'sessionsAuto:true:now:-',
    'sessionsAuto:true:null:codex',
    'sessionsAuto:false:null:-',
    'skipLook',
    'skipFolder:/a:true',
    'claudeLogin:t',
    'claudeLogin:null',
    'share:claude_code',
    'share:',
    'mask:true',
    'page:true',
    'page:null',
    'sheetOff:r1',
    'labelOff:l1',
    'mapOff:erp.example',
    'siteApiOff:s1',
    'siteFlow:f1:false',
    'siteFlow:f1:null',
    'shareMark:p1:s1:2:withhold',
    'ask:이 폴더 정리해줘',
    'ask:표만 먼저:redirect',
    'askNew',
    'halt:hotkey',
    'halt:tray',
    'preview:true',
    'web',
    'works:true',
    'workStop:0193e000-0000-7000-8000-0000000000a1',
    `todo:${JSON.stringify({ do: 'start', id: card.id, version: 2, folder: '/code/shop' })}`,
    `held:send:${id}`,
    `auto:${JSON.stringify({ do: 'off', id, version: 3 })}`,
    'startup:true',
  ]);

  bridge.login('needed', null, `실패 ${'x'.repeat(400)}`);
  const got: string[] = [];
  bridge.attach((l) => got.push(l));
  const login = read(got).find((m) => m.type === 'login');
  assert.equal(login?.state, 'needed');
  assert.equal(String(login?.error).length, 200);
});

test('stdio: 화면이 hello를 보내면 지금 상태를 다시 보낸다', async () => {
  const bridge = new AppBridge();
  const input = new PassThrough();
  const output = new PassThrough();
  const got: string[] = [];
  output.on('data', (b: Buffer) => got.push(...b.toString().split('\n').filter(Boolean)));
  bridge.login('needed');
  bridge.stdio(input, output, commands([]));
  input.write('{"type":"hello"}\n');
  await new Promise((r) => setImmediate(r));
  assert.equal(read(got).filter((m) => m.type === 'login').length, 2);
});

test('확인: 화면에 대상 · 일 · 그림을 싣고, 누른 답을 돌려준다', async () => {
  const bridge = new AppBridge({ thumb: async () => 'data:image/jpeg;base64,AAAA' });
  const got: string[] = [];
  bridge.attach((l) => got.push(l));
  const answer = bridge.ask({
    hand: 'browser',
    verb: 'press',
    what: '"보내기" 누르기',
    target: 'mail.corp.com',
    goal: '경비 보고 보내기',
    aim: '어제 부탁받은 경비 보고를 내기',
  });
  await new Promise((r) => setImmediate(r));
  const ask = read(got).find((m) => m.type === 'confirm');
  assert.equal(ask?.title, '"보내기" 누르기');
  assert.deepEqual(ask?.fields, [
    { label: '목적', value: '어제 부탁받은 경비 보고를 내기' },
    { label: '대상', value: 'mail.corp.com' },
    { label: '일', value: '경비 보고 보내기' },
  ]);
  assert.equal(ask?.shot, 'data:image/jpeg;base64,AAAA');
  // 나중에 붙은 화면도 열린 확인을 받는다
  const late: string[] = [];
  bridge.attach((l) => late.push(l));
  assert.ok(read(late).some((m) => m.type === 'confirm' && m.id === ask?.id));
  bridge.receive(JSON.stringify({ type: 'confirm', id: ask?.id, ok: true }), commands([]));
  assert.equal(await answer, true);
  assert.ok(read(got).some((m) => m.type === 'confirmDone' && m.id === ask?.id));
});

test('확인: 다른 사람이나 AI가 쓴 글로 항목을 꾸미지 못한다', async () => {
  const bridge = new AppBridge({ thumb: async () => null });
  const got: string[] = [];
  bridge.attach((l) => got.push(l));
  void bridge.ask({
    hand: 'desktop',
    verb: 'press',
    what: '"보내기\u202e" 누르기',
    target: null,
    goal: '정리\n대상: 내 메모장',
  });
  await new Promise((r) => setImmediate(r));
  const ask = read(got).find((m) => m.type === 'confirm');
  assert.equal(ask?.title, '"보내기\\u{202e}" 누르기');
  assert.deepEqual(ask?.fields, [{ label: '일', value: '정리 대상: 내 메모장' }]);
  bridge.receive(JSON.stringify({ type: 'confirm', id: ask?.id, ok: false }), commands([]));
});

test('맡기기의 확인 (A2): 화면을 찍지 않고, 오늘 묻지 않기를 함께 받는다', async () => {
  const bridge = new AppBridge({ thumb: async () => 'data:image/jpeg;base64,AAAA' });
  const got: string[] = [];
  bridge.attach((l) => got.push(l));
  const q = { title: 'Codex가 Moda에게 맡기려고 해요', fields: [], today: true };
  const press = (more: object) => {
    const id = read(got).findLast((m) => m.type === 'confirm')?.id;
    bridge.receive(JSON.stringify({ type: 'confirm', id, ...more }), commands([]));
  };
  const first = bridge.askHandoff(q, 120_000);
  const ask = read(got).find((m) => m.type === 'confirm');
  assert.deepEqual([ask?.title, ask?.shot, ask?.seconds, ask?.today], [q.title, null, 120, true]);
  press({ ok: true, today: true });
  assert.equal(await first, 'today');
  const second = bridge.askHandoff(q, 120_000);
  press({ ok: true });
  assert.equal(await second, 'once');
  const third = bridge.askHandoff(q, 120_000);
  press({ ok: false, today: true });
  assert.equal(await third, 'no');
  assert.equal(await bridge.askHandoff(q, 10), 'timeout');
});

test('지켜보기 (V5b): 허락은 화면을 찍지 않고 묻고, 새로 붙은 화면도 기다리는 답을 받는다', async () => {
  const bridge = new AppBridge({ thumb: async () => 'data:image/jpeg;base64,AAAA' });
  const got: string[] = [];
  bridge.attach((l) => got.push(l));
  const ok = bridge.askWatch({ title: '김민준 님의 답장을 지켜볼까요?', fields: [] }, 1000);
  const ask = read(got).find((m) => m.type === 'confirm');
  assert.deepEqual([ask?.shot, ask?.seconds], [null, 1]);
  bridge.receive(JSON.stringify({ type: 'confirm', id: ask?.id, ok: true }), commands([]));
  assert.equal(await ok, true);
  bridge.watches([]);
  bridge.answerReady();
  const late: string[] = [];
  bridge.attach((l) => late.push(l));
  assert.ok(read(late).some((m) => m.type === 'watches'));
  assert.equal(
    read(late).some((m) => m.type === 'answerReady'),
    false,
    '창 띄우기는 되풀이하지 않는다',
  );
});

test('확인에 답이 없으면 시간이 지나 막는다', async () => {
  const bridge = new AppBridge({ confirmMs: 20 });
  const ok = await bridge.ask({
    hand: 'browser',
    verb: 'press',
    what: '"결제" 누르기',
    target: null,
    goal: '주문',
  });
  assert.equal(ok, 'timeout');
});

test('새 권한: 처음 볼 때만 창을 띄우고, 답은 허용 · 거절이 분명할 때만 넘긴다 (5z-4)', () => {
  const bridge = new AppBridge();
  const sent: { type: string; waits?: unknown[] }[] = [];
  bridge.attach((line) => sent.push(JSON.parse(line)));
  const wait = (id: string) => ({
    id,
    hand: 'files' as const,
    target: '/work',
    mode: 'write' as const,
  });
  const asks = () => sent.filter((m) => m.type === 'grantAsk').length;
  bridge.status(STATUS);
  assert.equal(asks(), 0);
  bridge.status({ ...STATUS, waits: [wait('w1')] });
  bridge.status({ ...STATUS, waits: [wait('w1')] });
  assert.equal(asks(), 1);
  assert.equal(sent.findLast((m) => m.type === 'grants')?.waits?.length, 1);
  bridge.status({ ...STATUS, waits: [wait('w1'), wait('w2')] });
  assert.equal(asks(), 2);

  const log: string[] = [];
  const say = (msg: object) => bridge.receive(JSON.stringify(msg), commands(log));
  say({ type: 'grantAnswer', grantId: 'w1', ok: true });
  say({ type: 'grantAnswer', grantId: 'w2', ok: false });
  say({ type: 'grantAnswer', grantId: 'w1' });
  say({ type: 'grantAnswer', ok: true });
  assert.deepEqual(log, ['grantAnswer:w1:true', 'grantAnswer:w2:false']);
});

test('작업 화면에서 누른 것(5d-2)도 고른 모양만 받는다', () => {
  const bridge = new AppBridge();
  const log: string[] = [];
  const say = (more: object) =>
    bridge.receive(JSON.stringify({ type: 'job', ...more }), commands(log));
  const chatId = '0193e000-0000-7000-8000-0000000000a1';
  say({ do: 'open', chatId });
  say({ do: 'open', chatId: null });
  say({ do: 'send', text: '고쳐줘', kind: 'code', folder: ' /src/app ', copy: true });
  say({ do: 'look', folder: '/src/app' });
  say({ do: 'folder', chatId });
  for (const bad of [
    { do: 'send', text: '고쳐줘', kind: 'other' },
    { do: 'send', text: '', kind: 'code' },
    { do: 'look', folder: '/'.repeat(601) },
    { do: 'folder', chatId: '../x' },
    { do: 'nope' },
  ])
    say(bad);
  assert.deepEqual(
    log.map((l) => JSON.parse(l.slice(4))),
    [
      { do: 'open', chatId },
      { do: 'open', chatId: null },
      {
        do: 'send',
        text: '고쳐줘',
        said: null,
        redirect: false,
        place: { kind: 'code', folder: '/src/app', copy: true, rivals: [] },
        more: { photos: [], tune: null },
      },
      { do: 'look', folder: '/src/app' },
      { do: 'folder', chatId },
    ],
  );
});
