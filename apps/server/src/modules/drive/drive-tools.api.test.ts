import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, type TestUser } from '../../testing/api-client';

// 파일 D4 (2026-12-11): MCP drive · drive_read · drive_put. 보는 사람별: 작업 토큰(에이전트) · 러너 기기 · 관리자.
// 에이전트는 읽고 문서를 만들며, 자기(Moda)가 만든 문서에만 버전을 더한다. 관리자가 만든 문서는 owner_file,
// 휴지통의 것은 보이지 않고, 그림 같은 파일은 정보만(not_text). 지우기 · 옮기기 도구는 없다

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
      name: `파일 ${randomUUID().slice(0, 8)}`,
      tool: 'claude',
    }),
    201,
  );
  const task = ok(
    await api.request('POST', '/api/tasks', owner, {
      requestId: randomUUID(),
      agentId: agent.id,
      instruction: '회의록 정리',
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
      name: space.name || '파일',
      siteUrl: api.baseUrl,
      version: space.version,
    }),
  );
  runner = String(
    ok(
      await api.request('POST', '/api/devices/runner', owner, {
        requestId: randomUUID(),
        name: 'drive-runner',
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

const mark = randomUUID().slice(0, 8);
const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from('그림'),
]);

/** 관리자가 파일 하나를 올린다 */
async function upload(name: string, body: Buffer | string): Promise<Json> {
  const query = new URLSearchParams({ name, requestId: randomUUID() });
  const res = await fetch(`${api.baseUrl}/api/drive/files?${query}`, {
    method: 'POST',
    headers: { cookie: owner.header, 'content-type': 'application/octet-stream' },
    body: Buffer.from(body),
  });
  assert.equal(res.status, 201, await res.clone().text());
  return (await res.json()) as Json;
}

describe('파일 MCP (drive · drive_read · drive_put)', () => {
  test('러너 기기는 쓰지 못한다 (작업 토큰만)', async () => {
    assert.equal((await tool(runner, 'drive', {})).ok, false);
    const put = await tool(runner, 'drive_put', { request_id: randomUUID(), name: 'x', body: 'x' });
    assert.equal(put.ok, false);
  });

  test('만들기 → 읽기 → 자기 문서에 새 버전, 관리자에게 기록 알림', async () => {
    const put = { request_id: randomUUID(), name: `회의록 ${mark}`, body: '# 회의\n\n첫 안건' };
    const made = await tool(agentToken, 'drive_put', put);
    assert.ok(made.ok, made.body.text);
    assert.equal(made.body.kind, 'doc');
    assert.equal(made.body.revision, 1);
    const again = await tool(agentToken, 'drive_put', put);
    assert.equal(again.body.id, made.body.id, '같은 request_id는 처음 것');

    const read = await tool(agentToken, 'drive_read', { file_id: made.body.id });
    assert.ok(read.ok, read.body.text);
    assert.equal(read.body.text, '# 회의\n\n첫 안건');
    assert.equal(read.body.madeBy, 'moda');

    const next = await tool(agentToken, 'drive_put', {
      request_id: randomUUID(),
      file_id: made.body.id,
      base_version: made.body.version,
      body: '# 회의\n\n첫 안건 · 정리',
      note: '정리',
    });
    assert.ok(next.ok, next.body.text);
    assert.equal(next.body.revision, 2);
    const stale = await tool(agentToken, 'drive_put', {
      request_id: randomUUID(),
      file_id: made.body.id,
      base_version: made.body.version,
      body: '낡은 판',
    });
    assert.equal(stale.ok, false, '낡은 base_version은 막힌다');
    const first = await tool(agentToken, 'drive_read', { file_id: made.body.id, revision: 1 });
    assert.equal(first.body.text, '# 회의\n\n첫 안건', '앞 버전은 그대로');

    const detail = ok(await api.get(`/api/drive/files/${made.body.id}`, owner));
    assert.deepEqual(
      detail.revisions.map((r: Json) => [r.revision, r.madeBy, r.note]),
      [
        [2, 'moda', '정리'],
        [1, 'moda', null],
      ],
    );
    const { notifications } = ok(await api.get('/api/notifications', owner));
    const logged = notifications.filter(
      (n: Json) => n.kind === 'drive.moda_put' && n.link.endsWith(made.body.id),
    );
    assert.equal(logged.length, 1, '만들 때 한 줄 (같은 request_id는 다시 남기지 않는다)');
  });

  test('관리자가 만든 문서는 고치지 못한다 (owner_file) · 같은 이름 · 프로젝트 폴더 없음', async () => {
    const mine = ok(
      await api.request('POST', '/api/drive/docs', owner, {
        requestId: randomUUID(),
        name: `관리자 문서 ${mark}`,
      }),
      201,
    );
    const edit = await tool(agentToken, 'drive_put', {
      request_id: randomUUID(),
      file_id: mine.id,
      base_version: mine.version,
      body: 'AI가 바꾼 글',
    });
    assert.equal(edit.ok, false);
    assert.match(edit.body.text, /관리자가 만든 문서/);
    const taken = await tool(agentToken, 'drive_put', {
      request_id: randomUUID(),
      name: `관리자 문서 ${mark}`,
      body: '겹침',
    });
    assert.equal(taken.ok, false, '같은 자리 같은 이름은 막힌다');
    const noFolder = await tool(agentToken, 'drive_put', {
      request_id: randomUUID(),
      project_id: randomUUID(),
      name: '프로젝트 문서',
      body: '본문',
    });
    assert.equal(noFolder.ok, false);
    assert.match(noFolder.body.text, /프로젝트 폴더가 없어요/);
    const missing = await tool(agentToken, 'drive', { project_id: randomUUID() });
    assert.equal(missing.body.missing, true);
  });

  test('글자 파일은 글, 그림은 정보만, 휴지통의 것은 보이지 않는다 · 이름으로 찾기', async () => {
    const text = await upload(`메모 ${mark}.txt`, '글자 내용');
    const image = await upload(`그림 ${mark}.png`, PNG);
    const readText = await tool(agentToken, 'drive_read', { file_id: text.id });
    assert.equal(readText.body.text, '글자 내용');
    const readImage = await tool(agentToken, 'drive_read', { file_id: image.id });
    assert.equal(readImage.body.text, null);
    assert.equal(readImage.body.reason, 'not_text');

    const found = await tool(agentToken, 'drive', { query: mark });
    const names = found.body.files.map((f: Json) => f.id);
    assert.ok(names.includes(text.id) && names.includes(image.id));

    ok(
      await api.request('POST', `/api/drive/files/${text.id}/trash`, owner, {
        version: text.version,
      }),
    );
    const gone = await tool(agentToken, 'drive_read', { file_id: text.id });
    assert.equal(gone.ok, false, '휴지통의 파일은 읽지 못한다');
    const after = await tool(agentToken, 'drive', { query: `메모 ${mark}` });
    assert.equal(after.body.files.length, 0, '휴지통의 것은 찾기에 나오지 않는다');
    const root = await tool(agentToken, 'drive', {});
    assert.ok(Array.isArray(root.body.files));
  });
});
