import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { TestHub } from '../../../testing/hub-app';

// 허브에 맡기기 (H1 2026-12-17, docs/허브.md 5장): Moda(작업 토큰)가 hub_run으로 스크립트를 보내고,
// 서버는 먼저 permission → offline → paused → l2_unavailable를 거른다. dry_run(미리 보기)은 read 권한으로 된다.
// 허브가 알린 사건으로 상태가 바뀌고, 끝 결과는 서버 메모리에 10분. 물으면(escalate) hub_reply로 이어 간다.
// 관리자는 최근 것 · 하나의 사건을 보고 멈출 수 있다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let runToken: string;
let hub: TestHub;
let hubId: string;
let hubToken: string;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function tool(token: string, name: string, args: Json): Promise<{ ok: boolean; body: Json }> {
  const res = await api.mcp(token, 'tools/call', { name, arguments: args });
  const json = res.json();
  if (json.error) return { ok: false, body: { text: JSON.stringify(json.error) } };
  const result = json.result as {
    isError?: boolean;
    structuredContent?: Json;
    content: { text: string }[];
  };
  assert.ok(result, res.text);
  if (result.isError) return { ok: false, body: { text: result.content[0]?.text ?? '' } };
  return { ok: true, body: result.structuredContent ?? {} };
}

async function lease(token: string, chat: string): Promise<Json> {
  for (let round = 0; round < 20; round++) {
    const { body } = await tool(token, 'next_jobs', {
      wait_seconds: 0,
      limit: 10,
      tools: ['claude'],
    });
    const jobs = (body.jobs ?? []) as Json[];
    const mine = jobs.find((j) => j.task.payload?.chat?.chatId === chat);
    if (mine) return mine;
    if (jobs.length === 0) break;
  }
  throw new Error('빌린 일이 없다');
}

const plan = (more: Json = {}) => ({
  goal: '메일함 열기',
  scope: { hands: ['desktop'], apps: ['chrome'], sites: ['mail.google.com'] },
  steps: [
    {
      kind: 'exact',
      hand: 'desktop',
      verb: 'open',
      args: { app: 'chrome', url: 'https://mail.google.com' },
    },
  ],
  ...more,
});

const run = (args: Json) =>
  tool(runToken, 'hub_run', { hub_id: hubId, request_id: randomUUID(), wait_seconds: 0, ...args });

/** 허브가 보낸 사건이 적힐 때까지. 느린 컴퓨터에서도 되게 정한 시간만 기다리지 않는다. 안 오면 마지막 값을 준다 */
async function until<T>(read: () => Promise<T>, want: (value: T) => boolean): Promise<T> {
  const end = Date.now() + 5000;
  for (;;) {
    const value = await read();
    if (want(value) || Date.now() > end) return value;
    await new Promise((wake) => setTimeout(wake, 50));
  }
}

const hubNow = async () => ok(await api.get(`/api/hubs/${hubId}`, owner));

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  await api.useSiteUrl(owner);
  ok(
    await api.request('PUT', '/api/ai/claude/token', owner, {
      token: `sk-ant-oat01-${randomUUID()}`,
    }),
  );
  const runner = (await api.runnerDevice(owner, 'hub-runner')).token;
  const chat = ok(
    await api.request('POST', '/api/chats', owner, {
      requestId: randomUUID(),
      message: '메일 정리',
    }),
    201,
  );
  runToken = String((await lease(runner, String(chat.id))).run_token);
  hubToken = await TestHub.device(api, owner, 'script 노트북');
  hub = await TestHub.ready(api, hubToken, { name: '맡기는 노트북' });
  const { hubs } = ok(await api.get('/api/hubs', owner));
  hubId = (hubs as Json[]).find((h) => h.name === '맡기는 노트북')?.id;
});

after(() => {
  hub.close();
  return api.close();
});

describe('허브에 맡기기 (hub_list · hub_run · hub_status · hub_reply · hub_stop)', () => {
  test('hub_list는 작업 토큰만', async () => {
    const listed = await tool(runToken, 'hub_list', {});
    assert.ok(listed.ok, listed.body.text);
    assert.ok((listed.body.hubs as Json[]).some((h) => h.id === hubId && h.online));
    const hubDevice = await TestHub.device(api, owner, 'script 다른 허브');
    assert.equal((await tool(hubDevice, 'hub_list', {})).ok, false);
  });

  test('권한이 없으면 permission. read 권한이어도 맡긴다 (읽기 · 쓰기는 허브가 동작마다)', async () => {
    const denied = await run({ script: plan() });
    assert.equal(denied.ok, false);
    assert.match(denied.body.text, /permission/);
    // 없앤 browser 손은 모양에서 거절하고 desktop 손을 알려 준다 (H4f)
    const old = await run({
      script: plan({ scope: { hands: ['browser'], sites: ['mail.google.com'] }, steps: [] }),
    });
    assert.equal(old.ok, false);
    assert.match(old.body.text, /desktop 손/);
    ok(
      await api.request('POST', `/api/hubs/${hubId}/grants`, owner, {
        hand: 'desktop',
        target: 'chrome',
        mode: 'read',
      }),
      201,
    );
    await hub.next('grants');
    const real = await run({ script: plan(), wait_seconds: 0 });
    assert.ok(real.ok, real.body.text);
    assert.equal((await hub.next('script')).data.id, real.body.id);
    hub.send('event', { scriptId: real.body.id, kind: 'script.end', data: { status: 'failed' } });
    const dry = await run({ script: plan(), dry_run: true });
    assert.ok(dry.ok, dry.body.text);
    assert.deepEqual([dry.body.status, dry.body.dryRun], ['sent', true]);
    const sent = await hub.next('script');
    assert.deepEqual([sent.data.id, sent.data.dryRun], [dry.body.id, true]);
    hub.send('event', {
      scriptId: dry.body.id,
      kind: 'script.end',
      data: { status: 'done' },
      result: { found: 3 },
    });
    const done = await tool(runToken, 'hub_status', { script_id: dry.body.id, wait_seconds: 5 });
    assert.deepEqual([done.body.status, done.body.result], ['done', { found: 3 }]);
  });

  test('쓰기 권한이면 맡기고, 사건으로 돌다 끝난다. 같은 request_id는 같은 스크립트', async () => {
    ok(
      await api.request('POST', `/api/hubs/${hubId}/grants`, owner, {
        hand: 'desktop',
        target: 'chrome',
        mode: 'write',
      }),
      201,
    );
    await hub.next('grants');
    const requestId = randomUUID();
    const first = await run({ script: plan(), request_id: requestId });
    assert.ok(first.ok, first.body.text);
    const again = await run({ script: plan(), request_id: requestId });
    assert.equal(again.body.id, first.body.id);
    await hub.next('script');
    const other = await run({
      script: { ...plan(), goal: '다른 목표' },
      request_id: requestId,
      dry_run: true,
    });
    assert.notEqual(other.body.id, first.body.id, '내용이 다르면 옛 스크립트를 돌려주지 않는다');
    await hub.next('script');
    hub.send('event', { scriptId: other.body.id, kind: 'script.end', data: { status: 'done' } });
    hub.send('event', {
      scriptId: first.body.id,
      kind: 'step.start',
      data: { step: 0, label: 'mail.google.com 열기' },
    });
    hub.send('event', { scriptId: first.body.id, kind: 'l2.turn', data: { ms: 420 } });
    const working = await until(hubNow, (h) => h.now?.status === 'running');
    assert.deepEqual(
      [working.now?.scriptId, working.now?.status],
      [first.body.id, 'running'],
      '지금 하는 일이 허브에 보인다 (H1d)',
    );
    hub.send('event', {
      scriptId: first.body.id,
      kind: 'script.end',
      data: { status: 'done', summary: '열었어요' },
    });
    const done = await tool(runToken, 'hub_status', { script_id: first.body.id, wait_seconds: 5 });
    assert.equal(done.body.status, 'done');
    const detail = ok(await api.get(`/api/hub-scripts/${first.body.id}`, owner));
    assert.deepEqual(
      detail.events.map((e: Json) => e.kind),
      ['step.start', 'l2.turn', 'script.end'],
    );
    assert.deepEqual(detail.steps, [{ label: 'mail.google.com 열기', state: 'done' }]);
    // 쓴 글자가 든 원문과 화면 · 파일이 든 끝 결과는 웹에 보내지 않는다 (Moda의 도구만)
    assert.deepEqual(['script' in detail, 'result' in detail], [false, false]);
    assert.equal(ok(await api.get(`/api/hubs/${hubId}`, owner)).now, null);
    const { scripts } = ok(await api.get(`/api/hubs/${hubId}/scripts`, owner));
    assert.ok((scripts as Json[]).some((s) => s.id === first.body.id));
    assert.equal(
      (await api.get(`/api/hub-scripts/${first.body.id}`, TestUser.visitor)).status,
      403,
    );
  });

  test('물으면 escalated, hub_reply로 이어 가고 hub_stop으로 멈춘다', async () => {
    const started = await run({ script: plan() });
    await hub.next('script');
    hub.send('event', {
      scriptId: started.body.id,
      kind: 'escalate',
      data: { question: '로그인 화면이에요' },
    });
    const asked = await tool(runToken, 'hub_status', {
      script_id: started.body.id,
      wait_seconds: 5,
    });
    assert.equal(asked.body.status, 'escalated');
    const replied = await tool(runToken, 'hub_reply', {
      script_id: started.body.id,
      steps: [{ kind: 'intent', text: '받은편지함으로 가기' }],
      wait_seconds: 0,
    });
    assert.ok(replied.ok, replied.body.text);
    assert.equal(replied.body.status, 'running');
    assert.equal((await hub.next('reply')).data.id, started.body.id);
    const notAsked = await tool(runToken, 'hub_reply', {
      script_id: started.body.id,
      steps: [{ kind: 'intent', text: '다시' }],
    });
    assert.match(notAsked.body.text, /not_escalated/);
    const stopped = await tool(runToken, 'hub_stop', { script_id: started.body.id });
    assert.equal(stopped.body.status, 'stopped');
    assert.equal((await hub.next('stop')).data.id, started.body.id);
    hub.send('event', { scriptId: started.body.id, kind: 'script.end', data: { status: 'done' } });
    const still = ok(await api.get(`/api/hub-scripts/${started.body.id}`, owner));
    assert.equal(still.status, 'stopped');
  });

  test('줄 서면 sent 그대로 waiting, 확인을 기다리면 알림, 확인이 끝나면 읽음 (H3c)', async () => {
    const started = await run({ script: plan() });
    await hub.next('script');
    const id = started.body.id;
    hub.send('event', { scriptId: id, kind: 'queued', data: { ahead: 1 } });
    const inLine = await until(
      () => tool(runToken, 'hub_status', { script_id: id }),
      (s) => Boolean(s.body.waiting),
    );
    assert.ok(inLine.ok, inLine.body.text);
    assert.deepEqual(
      [inLine.body.status, inLine.body.waiting],
      ['sent', { for: 'queue', ahead: 1 }],
    );
    hub.send('event', {
      scriptId: id,
      kind: 'step.start',
      data: { step: 0, label: '삭제 누르기' },
    });
    hub.send('event', {
      scriptId: id,
      kind: 'confirm.wait',
      data: { step: 0, what: '"삭제" 누르기', until: '2026-12-17T10:00:00.000Z' },
    });
    const waiting = await until(hubNow, (h) => h.now?.waiting?.for === 'confirm');
    assert.deepEqual(waiting.now?.waiting, {
      for: 'confirm',
      step: 0,
      what: '"삭제" 누르기',
      until: '2026-12-17T10:00:00.000Z',
    });
    const notice = async () =>
      (ok(await api.get('/api/notifications', owner)).notifications as Json[]).find(
        (n) => n.kind === 'hub.confirm' && n.link === `/admin/hubs?hub=${hubId}`,
      );
    const posted = await until(notice, (n) => n?.read === false);
    assert.deepEqual([posted?.title, posted?.read], ['맡기는 노트북에서 확인 기다려요', false]);
    hub.send('event', { scriptId: id, kind: 'confirm.done', data: { step: 0, result: 'yes' } });
    const script = async () => ok(await api.get(`/api/hub-scripts/${id}`, owner));
    assert.equal((await until(script, (s) => s.waiting === null)).waiting, null);
    assert.equal(
      (await until(notice, (n) => n?.read === true))?.read,
      true,
      '확인이 끝나면 알림은 읽음',
    );
    hub.send('event', { scriptId: id, kind: 'script.end', data: { status: 'done' } });
    assert.equal((await until(script, (s) => s.status === 'done')).status, 'done');
  });

  test('화면 일의 결과: 못 끝낸 까닭이 기록에 남고 앱마다 성공을 센다. 옛 앱은 빼고 알린다 (D1c-1)', async () => {
    ok(
      await api.request('POST', `/api/hubs/${hubId}/grants`, owner, {
        hand: 'desktop',
        target: 'outcomeapp',
        mode: 'write',
      }),
      201,
    );
    await hub.next('grants');
    const work = async (did?: Json) => {
      const r = await tool(runToken, 'hub_do', {
        hub_id: hubId,
        request_id: randomUUID(),
        goal: '모임 약속 잡기',
        app: 'outcomeapp',
        wait_seconds: 0,
      });
      assert.ok(r.ok, r.body.text);
      await hub.next('script');
      const data = { status: 'done', summary: '마쳤어요', ...(did ? { did } : {}) };
      hub.send('event', { scriptId: r.body.id, kind: 'script.end', data });
      const read = async () => ok(await api.get(`/api/hub-scripts/${r.body.id}`, owner));
      return until(read, (s) => s.status === 'done');
    };
    const list = async (query = '') =>
      ok(await api.get(`/api/app-notes/outcomes${query}`, owner)) as Json;
    const spot = (l: Json) => (l.outcomes as Json[]).find((o) => o.app === 'outcomeapp');

    assert.equal((await work()).did, null);
    const old = await list();
    assert.deepEqual([spot(old), old.outdated.includes('맡기는 노트북')], [undefined, true]);

    const app = 'OutcomeApp';
    await work({ done: true, app, turns: 4, ms: 20_000, pressed: 6, named: 6, routine: 5 });
    await work({ done: true, app, turns: 6, ms: 30_000, pressed: 4, named: 2, routine: 0 });
    const failed = await work({
      done: false,
      why: 'loop',
      app,
      turns: 12,
      ms: 90_000,
      text: '비밀',
    });
    assert.deepEqual(failed.did, {
      done: false,
      why: 'loop',
      app: 'outcomeapp',
      turns: 12,
      ms: 90_000,
    });
    assert.doesNotMatch(JSON.stringify(failed), /비밀/);
    await work({ done: false, why: '모르는 까닭', app, turns: 1, ms: 1 });

    const now = await list('?days=7');
    assert.deepEqual([now.days, now.outdated.includes('맡기는 노트북')], [7, false]);
    const { fails, why, ...sum } = spot(now) as Json;
    assert.deepEqual(sum, {
      os: 'macos',
      app: 'outcomeapp',
      site: null,
      runs: 4,
      done: 2,
      turns: 5,
      ms: 25_000,
      named: 0.8,
      routine: { runs: 1, ms: 20_000, plainMs: 30_000 },
    });
    assert.deepEqual(
      new Map(why.map((w: Json) => [w.code, w.count])),
      new Map([
        ['loop', 1],
        ['gave_up', 1],
      ]),
    );
    assert.deepEqual(
      fails.map((f: Json) => [f.why, f.goal]),
      [
        ['gave_up', '모임 약속 잡기'],
        ['loop', '모임 약속 잡기'],
      ],
    );
    const { scripts } = ok(await api.get(`/api/hubs/${hubId}/scripts`, owner));
    assert.equal((scripts as Json[]).find((s) => s.id === failed.id)?.did.why, 'loop');
    assert.equal((await api.get('/api/app-notes/outcomes?days=0', owner)).status, 400);
    assert.equal((await api.get('/api/app-notes/outcomes?days=x', owner)).status, 400);
  });

  test('끝나지 않은 스크립트가 5개면 busy, 미리 보기는 막지 않는다', async () => {
    const opened: string[] = [];
    for (let i = 0; i < 5; i++) {
      const r = await run({ script: plan() });
      assert.ok(r.ok, r.body.text);
      opened.push(r.body.id);
      await hub.next('script');
    }
    assert.match((await run({ script: plan() })).body.text, /busy/);
    const dry = await run({ script: plan(), dry_run: true });
    assert.ok(dry.ok, dry.body.text);
    await hub.next('script');
    hub.send('event', { scriptId: dry.body.id, kind: 'script.end', data: { status: 'done' } });
    const ended = { script_id: dry.body.id, wait_seconds: 5 };
    assert.equal((await tool(runToken, 'hub_status', ended)).body.status, 'done');
    for (const id of opened) await tool(runToken, 'hub_stop', { script_id: id });
    for (const _ of opened) await hub.next('stop');
  });

  test('멈춘 허브는 paused, L2 없는 허브의 intent는 l2_unavailable, 끊기면 offline', async () => {
    hub.send('pause', { paused: true });
    await hub.next('grants');
    assert.match((await run({ script: plan() })).body.text, /paused/);
    hub.send('pause', { paused: false });
    await hub.next('grants');
    hub.send('state', { l2: { ready: false, model: null } });
    await until(hubNow, (h) => h.l2Ready === false);
    const intent = plan({ steps: [{ kind: 'intent', text: '안 읽은 메일 열기' }] });
    assert.match((await run({ script: intent })).body.text, /l2_unavailable/);
    assert.ok((await run({ script: plan() })).ok);
    await hub.next('script');
    hub.close();
    await hub.closed();
    await until(hubNow, (h) => h.online === false);
    assert.match((await run({ script: plan() })).body.text, /offline/);
  });

  test('다시 붙으면 끝나지 않은 스크립트를 다시 받는다. 관리자가 멈출 수 있다', async () => {
    hub = await TestHub.ready(api, hubToken);
    const { scripts } = ok(await api.get(`/api/hubs/${hubId}/scripts`, owner));
    const open = (scripts as Json[]).find((s) => s.status === 'sent');
    assert.ok(open);
    assert.equal((await hub.next('script')).data.id, open.id);
    const stopped = ok(await api.request('POST', `/api/hub-scripts/${open.id}/stop`, owner));
    assert.equal(stopped.status, 'stopped');
  });
});
