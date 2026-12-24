import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, type TestUser } from '../../../testing/api-client';
import { TestHub } from '../../../testing/hub-app';

// 보고 → 생각하고 → 하기 (H4e 2026-12-18, docs/허브.md 8k장): hub_look은 화면 전체를 보는 짧은 스크립트,
// hub_act는 데스크톱 단계 몇 개 + 끝의 보기. 둘 다 hub_run과 같은 길이고, 끝 결과의 그림은 MCP image로 붙는다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let runToken: string;
let hub: TestHub;
let hubId: string;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

/** 도구를 부르고 글 · 그림을 함께 돌려준다 */
async function call(
  name: string,
  args: Json,
): Promise<{ ok: boolean; body: Json; images: Json[] }> {
  const res = await api.mcp(runToken, 'tools/call', { name, arguments: args });
  const json = res.json();
  if (json.error) return { ok: false, body: { text: JSON.stringify(json.error) }, images: [] };
  const result = json.result as { isError?: boolean; structuredContent?: Json; content: Json[] };
  if (result.isError)
    return { ok: false, body: { text: result.content[0]?.text ?? '' }, images: [] };
  return {
    ok: true,
    body: result.structuredContent ?? {},
    images: result.content.filter((c) => c.type === 'image'),
  };
}

async function lease(token: string, chat: string): Promise<Json> {
  for (let round = 0; round < 20; round++) {
    const res = await api.mcp(token, 'tools/call', {
      name: 'next_jobs',
      arguments: { wait_seconds: 0, limit: 10, tools: ['claude'] },
    });
    const jobs = ((res.json() as Json).result?.structuredContent?.jobs ?? []) as Json[];
    const mine = jobs.find((j) => j.task.payload?.chat?.chatId === chat);
    if (mine) return mine;
    if (jobs.length === 0) break;
  }
  throw new Error('빌린 일이 없다');
}

/** 허브가 받은 스크립트를 끝내며 결과를 싣는다 */
async function finish(result: Json): Promise<Json> {
  const sent = await hub.next('script');
  hub.send('event', {
    scriptId: sent.data.id,
    kind: 'script.end',
    data: { status: 'done' },
    result,
  });
  return sent.data;
}

const SHOT = Buffer.from('jpeg').toString('base64');

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  await api.useSiteUrl(owner);
  ok(
    await api.request('PUT', '/api/ai/claude/token', owner, {
      token: `sk-ant-oat01-${randomUUID()}`,
    }),
  );
  const runner = (await api.runnerDevice(owner, 'look-runner')).token;
  const chat = ok(
    await api.request('POST', '/api/chats', owner, {
      requestId: randomUUID(),
      message: '화면 보기',
    }),
    201,
  );
  runToken = String((await lease(runner, String(chat.id))).run_token);
  const token = await TestHub.device(api, owner, 'look 노트북');
  hub = await TestHub.ready(api, token, { name: '보는 노트북' });
  const { hubs } = ok(await api.get('/api/hubs', owner));
  hubId = (hubs as Json[]).find((h) => h.name === '보는 노트북')?.id;
});

after(() => {
  hub.close();
  return api.close();
});

describe('hub_look · hub_act', () => {
  test('화면 전체는 데스크톱 전체 권한이 있어야 하고, 그림은 MCP image로 붙는다', async () => {
    const denied = await call('hub_look', { hub_id: hubId });
    assert.equal(denied.ok, false);
    assert.match(denied.body.text, /permission/);
    ok(
      await api.request('POST', `/api/hubs/${hubId}/grants`, owner, {
        hand: 'desktop',
        target: '',
        mode: 'read',
      }),
      201,
    );
    await hub.next('grants');
    const looking = call('hub_look', { hub_id: hubId, monitor: 2 });
    const script = await finish({
      outputs: [
        { type: 'image/jpeg', image: SHOT, width: 10, windows: [{ id: 'w1', app: 'excel' }] },
      ],
    });
    assert.equal(script.script.goal, '화면 보기');
    assert.deepEqual(script.script.steps, [
      { kind: 'exact', hand: 'desktop', verb: 'screen', args: { monitor: 2 } },
    ]);
    const seen = await looking;
    assert.ok(seen.ok, seen.body.text);
    assert.equal(seen.body.result.outputs[0].image, '[그림 1]');
    assert.equal(seen.body.result.outputs[0].windows[0].app, 'excel');
    assert.deepEqual(seen.images, [{ type: 'image', data: SHOT, mimeType: 'image/jpeg' }]);
  });

  test('hub_act는 why가 goal, 단계 셋까지, 끝에 다시 본다. 앱을 적으면 그 창을 본다', async () => {
    ok(
      await api.request('POST', `/api/hubs/${hubId}/grants`, owner, {
        hand: 'desktop',
        target: '',
        mode: 'write',
      }),
      201,
    );
    await hub.next('grants');
    const acting = call('hub_act', {
      hub_id: hubId,
      request_id: randomUUID(),
      why: '엑셀 창을 앞으로',
      steps: [{ verb: 'window', args: { id: 'w1', app: 'excel' } }],
    });
    const script = await finish({
      outputs: [{ app: 'excel' }, { type: 'image/jpeg', image: SHOT }],
    });
    assert.equal(script.script.goal, '엑셀 창을 앞으로');
    assert.deepEqual(
      script.script.steps.map((s: Json) => s.verb),
      ['window', 'screen'],
    );
    const done = await acting;
    assert.ok(done.ok, done.body.text);
    assert.equal(done.images.length, 1);

    const windowed = call('hub_act', {
      hub_id: hubId,
      request_id: randomUUID(),
      why: '저장',
      apps: ['excel'],
      steps: [{ verb: 'key', args: { key: 'ctrl+s' } }],
    });
    const second = await finish({ outputs: [] });
    assert.deepEqual(second.script.scope.apps, ['excel']);
    assert.equal(second.script.steps.at(-1).verb, 'shot');
    assert.ok((await windowed).ok);

    const wide = await call('hub_act', {
      hub_id: hubId,
      request_id: randomUUID(),
      why: '저장',
      apps: ['excel'],
      look: 'screen',
      steps: [{ verb: 'key', args: { key: 'ctrl+s' } }],
    });
    assert.equal(wide.ok, false);
    assert.match(wide.body.text, /apps를 비워요/);
    const many = await call('hub_act', {
      hub_id: hubId,
      request_id: randomUUID(),
      why: '많이',
      steps: [{ verb: 'tree' }, { verb: 'tree' }, { verb: 'tree' }, { verb: 'tree' }],
    });
    assert.equal(many.ok, false);
  });

  test('hub_do는 do 한 단계짜리 스크립트고, 앱을 적으면 그 앱만 · 다시 하지 않는다 · 큰 사진도 온다 (V1)', async () => {
    const doing = call('hub_do', {
      hub_id: hubId,
      request_id: randomUUID(),
      goal: '김민수에게 안녕 보내기',
      app: 'kakaotalk',
      tab: '받은편지함',
      aim: '어제 물어본 것에 답하기',
      steps: [{ do: '대화창 열기', until: '김민수의 대화창' }, { do: '보내기' }],
      seconds: 60,
    });
    const big = 'A'.repeat(320 * 1024);
    const sent = await finish({
      outputs: [{ done: true, turns: 3, type: 'image/jpeg', image: big }],
    });
    assert.deepEqual(sent.script.scope.apps, ['kakaotalk']);
    assert.deepEqual(sent.script.steps, [
      {
        kind: 'exact',
        hand: 'desktop',
        verb: 'do',
        args: {
          goal: '김민수에게 안녕 보내기',
          seconds: 60,
          app: 'kakaotalk',
          tab: '받은편지함',
          aim: '어제 물어본 것에 답하기',
          steps: [{ do: '대화창 열기', until: '김민수의 대화창' }, { do: '보내기' }],
        },
      },
    ]);
    assert.equal(sent.script.limits.retries, 0);
    assert.equal(sent.script.background, 'off');
    const done = await doing;
    assert.ok(done.ok, done.body.text);
    assert.equal(done.body.result.outputs[0].done, true);
    assert.equal(done.images[0]?.data.length, big.length);
    const long = { hub_id: hubId, request_id: randomUUID(), goal: '무엇', seconds: 9999 };
    assert.equal((await call('hub_do', long)).ok, false);
    const one = { hub_id: hubId, request_id: randomUUID(), goal: '무엇', steps: [{ do: '하나' }] };
    assert.equal((await call('hub_do', one)).ok, false);
  });

  test('배경 창 모드: background를 스크립트에 싣고, 사람이 쓰는 중인지는 hub_list의 inUse (5i)', async () => {
    const before = (await call('hub_list', {})).body;
    const mine = () => (before.hubs as Json[]).find((h) => h.id === hubId);
    assert.equal(mine()?.inUse, null);
    hub.send('state', { l2: { ready: false }, user_idle_s: 4 });
    let seen: Json | undefined;
    for (let i = 0; i < 20 && seen?.inUse !== true; i++) {
      await new Promise((r) => setTimeout(r, 50));
      seen = ((await call('hub_list', {})).body.hubs as Json[]).find((h) => h.id === hubId);
    }
    assert.equal(seen?.inUse, true);

    const acting = call('hub_act', {
      hub_id: hubId,
      request_id: randomUUID(),
      why: '뒤에서 저장',
      background: 'on',
      steps: [{ verb: 'press', args: { role: 'button', name: '저장' } }],
    });
    const script = await finish({ outputs: [] });
    assert.equal(script.script.background, 'on');
    assert.ok((await acting).ok);
    const wrong = await call('hub_act', {
      hub_id: hubId,
      request_id: randomUUID(),
      why: '틀린 값',
      background: 'maybe',
      steps: [{ verb: 'tree' }],
    });
    assert.equal(wrong.ok, false);
  });
});
