import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, type TestUser } from '../../testing/api-client';

// 캘린더 C3 (2026-12-11): MCP calendar · calendar_put. 보는 사람별: 작업 토큰(에이전트) · 러너 기기 · 관리자.
// 에이전트는 읽고 만들며, 자기(Moda)가 만든 일정만 고친다. 관리자가 만든 일정은 owner_event, 지우는 도구는 없다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let runner: string;
let agentToken: string;

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

/** 서울 시각 (2032년 2월, 다른 시험과 겹치지 않는 때) */
const seoul = (day: number, hour: number, minute = 0) =>
  new Date(Date.UTC(2032, 1, day, hour - 9, minute)).toISOString();

async function tool(token: string, name: string, args: Json): Promise<{ ok: boolean; body: Json }> {
  const res = await api.mcp(token, 'tools/call', { name, arguments: args });
  const result = res.json().result as {
    isError?: boolean;
    structuredContent?: Json;
    content: { text: string }[];
  };
  assert.ok(result, res.text);
  if (result.isError) return { ok: false, body: { text: result.content[0]?.text ?? '' } };
  return { ok: true, body: result.structuredContent ?? {} };
}

/** 에이전트 하나에 일을 맡기고 러너가 빌려 작업 토큰을 받는다 */
async function runToken(): Promise<string> {
  const agent = ok(
    await api.request('POST', '/api/agents', owner, {
      requestId: randomUUID(),
      name: `캘린더 ${randomUUID().slice(0, 8)}`,
      tool: 'claude',
    }),
    201,
  );
  const task = ok(
    await api.request('POST', '/api/tasks', owner, {
      requestId: randomUUID(),
      agentId: agent.id,
      instruction: '다음 주 회의 잡기',
    }),
    201,
  );
  for (let round = 0; round < 20; round++) {
    const { body } = await tool(runner, 'next_jobs', {
      wait_seconds: 0,
      limit: 10,
      tools: ['claude'],
    });
    const jobs = body.jobs as Json[];
    const mine = jobs.find((j) => j.task.id === task.id);
    if (mine) return String(mine.run_token);
    if (jobs.length === 0) break;
  }
  throw new Error('빌린 일이 없다');
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  const space = ok(await api.get('/api/space'));
  ok(
    await api.request('PUT', '/api/space', owner, {
      name: space.name || '캘린더',
      siteUrl: api.baseUrl,
      version: space.version,
    }),
  );
  runner = String(
    ok(
      await api.request('POST', '/api/devices/runner', owner, {
        requestId: randomUUID(),
        name: 'calendar-runner',
      }),
      201,
    ).token,
  );
  ok(
    await api.request('PUT', '/api/ai/claude/token', owner, {
      token: `sk-ant-oat01-${randomUUID()}`,
    }),
  );
  agentToken = await runToken();
});

after(() => api.close());

describe('캘린더 MCP (calendar · calendar_put)', () => {
  test('러너 기기는 쓰지 못한다 (작업 토큰만)', async () => {
    const read = await tool(runner, 'calendar', { from: seoul(1, 0), to: seoul(2, 0) });
    assert.equal(read.ok, false);
  });

  test('만들기 → 읽기 → 자기 일정 고치기, 관리자에게 기록 알림', async () => {
    const requestId = randomUUID();
    const put = {
      request_id: requestId,
      title: '주간 회의',
      starts_at: seoul(3, 15),
      ends_at: seoul(3, 16),
      time_zone: 'Asia/Seoul',
      remind_minutes: [30],
    };
    const made = await tool(agentToken, 'calendar_put', put);
    assert.ok(made.ok, made.body.text);
    assert.equal(made.body.madeBy, 'moda');
    assert.equal(made.body.allDay, false);
    assert.deepEqual(made.body.remindMinutes, [30]);
    // 같은 request_id는 처음 것
    const again = await tool(agentToken, 'calendar_put', put);
    assert.equal(again.body.id, made.body.id);

    const read = await tool(agentToken, 'calendar', { from: seoul(1, 0), to: seoul(10, 0) });
    assert.ok(read.ok, read.body.text);
    assert.ok(read.body.events.some((e: Json) => e.id === made.body.id));
    assert.ok(Array.isArray(read.body.feeds));

    const moved = await tool(agentToken, 'calendar_put', {
      request_id: randomUUID(),
      event_id: made.body.id,
      base_version: made.body.version,
      starts_at: seoul(4, 15),
      ends_at: seoul(4, 16),
    });
    assert.ok(moved.ok, moved.body.text);
    assert.equal(moved.body.title, '주간 회의', '보내지 않은 칸은 그대로');
    assert.equal(moved.body.startsAt, seoul(4, 15));
    const stale = await tool(agentToken, 'calendar_put', {
      request_id: randomUUID(),
      event_id: made.body.id,
      base_version: made.body.version,
      title: '낡은 판',
    });
    assert.equal(stale.ok, false, '낡은 base_version은 막힌다');

    const { notifications } = ok(await api.get('/api/notifications', owner));
    const logged = notifications.filter(
      (n: Json) => n.kind === 'calendar.moda_put' && n.link.endsWith(made.body.id),
    );
    assert.equal(logged.length, 1, '만들 때 한 줄 (같은 request_id는 다시 남기지 않는다)');
  });

  test('관리자가 만든 일정은 고치지 못한다 (owner_event), 입력 검사', async () => {
    const mine = ok(
      await api.request('POST', '/api/calendar/events', owner, {
        requestId: randomUUID(),
        title: '관리자 약속',
        startsAt: seoul(5, 10),
        endsAt: seoul(5, 11),
        allDay: false,
        timeZone: 'Asia/Seoul',
      }),
      201,
    );
    const edit = await tool(agentToken, 'calendar_put', {
      request_id: randomUUID(),
      event_id: mine.id,
      base_version: mine.version,
      title: 'AI가 바꾼 제목',
    });
    assert.equal(edit.ok, false);
    assert.match(edit.body.text, /관리자가 만든 일정/);

    const missing = await tool(agentToken, 'calendar_put', {
      request_id: randomUUID(),
      title: '시각 없음',
      time_zone: 'Asia/Seoul',
    });
    assert.equal(missing.ok, false, '만들 때 시작 · 끝은 필수');
    const tooLong = await tool(agentToken, 'calendar', { from: seoul(1, 0), to: seoul(1, 0) });
    assert.equal(tooLong.ok, false, '끝이 시작보다 앞이면 막힌다');
  });
});
