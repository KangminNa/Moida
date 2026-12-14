import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { Database } from '../../platform';

// 도구 들이기 (docs/운영.md 13.5 P7 · D27): 설정 견주기(api/config-trials)와 바깥 스킬 가져오기(api/skill-drafts/import).
// 견주기는 관리자만 열고 · 승인하고 · 반영한다. 골든 과제가 없는 에이전트는 승인할 수 없다(422).
// 가져오기의 바깥 주소는 루프백의 가짜 서버다 (MOIDA_OAUTH_TEST_LOOPBACK=1일 때만 https로 적은 127.0.0.1을 http로 연다).
// AI는 띄우지 않는다

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

const LOOPBACK = 'MOIDA_OAUTH_TEST_LOOPBACK';

let api: ApiClient;
let owner: TestUser;
let db: Database;
let fake: Server;
let base: string;
let agentId: string;

const SKILL = [
  '---',
  'name: tidy-notes',
  'description: Use when tidying meeting notes into three bullet points',
  '---',
  '',
  '# 회의 메모 정리',
  '',
  '1. 결정 · 할 일 · 열린 질문으로 나눈다.',
  '2. 한 줄에 하나씩 적는다.',
  '',
].join('\n');

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

before(async () => {
  process.env[LOOPBACK] = '1';
  fake = createServer((req, res) => {
    if (req.url === '/skills/tidy/SKILL.md') {
      res.writeHead(200, { 'content-type': 'text/markdown' });
      res.end(SKILL);
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((done) => fake.listen(0, '127.0.0.1', done));
  base = `https://127.0.0.1:${(fake.address() as AddressInfo).port}`;
  api = await ApiClient.start();
  owner = await api.signIn();
  db = api.service(Database);
  // 대화를 열면 대표 Moda가 생긴다 (에이전트는 Moda 하나, 2026-12-14)
  ok(
    await api.request('POST', '/api/chats', owner, {
      requestId: randomUUID(),
      message: '견주기 시험',
    }),
    201,
  );
  const [agent] = await db.sql`
    SELECT id FROM task.agents WHERE lead AND deleted_at IS NULL LIMIT 1`;
  assert.ok(agent, '대표가 없다');
  agentId = String(agent.id);
});

after(async () => {
  await api.close();
  await new Promise<void>((done) => fake.close(() => done()));
  delete process.env[LOOPBACK];
});

describe('설정 견주기', () => {
  test('방문자 · write 기기는 읽지도 열지도 못한다', async () => {
    assert.ok([401, 403].includes((await api.get('/api/config-trials')).status));
    const writer = {
      authorization: `Bearer ${await api.writeDevice(owner, `trial-writer-${randomUUID().slice(0, 6)}`)}`,
    };
    assert.equal(
      (await api.request('GET', '/api/config-trials', TestUser.visitor, undefined, writer)).status,
      403,
    );
    assert.equal(
      (
        await api.request(
          'POST',
          '/api/config-trials',
          TestUser.visitor,
          { kind: 'model', agentId, candidate: 'sonnet' },
          writer,
        )
      ).status,
      403,
    );
    assert.equal(
      (
        await api.request(
          'POST',
          '/api/skill-drafts/import',
          TestUser.visitor,
          { url: `${base}/skills/tidy/SKILL.md` },
          writer,
        )
      ).status,
      403,
    );
  });

  test('관리자는 견주기를 열고, 같은 것은 409, 골든 과제가 없으면 승인 422, 거두면 끝난다', async () => {
    const listed = ok(await api.get('/api/config-trials', owner));
    assert.ok(Array.isArray(listed.trials));
    assert.ok((listed.choices.agents as Json[]).some((a) => a.id === agentId));
    assert.equal(typeof listed.rules.k, 'number');

    const trial = ok(
      await api.request('POST', '/api/config-trials', owner, {
        kind: 'model',
        agentId,
        candidate: 'sonnet',
        reason: '글이 길어져 더 가벼운 모델로 견준다',
      }),
      201,
    );
    assert.equal(trial.status, 'proposed');
    assert.equal(trial.proposedBy, 'owner');
    assert.equal(trial.costMargin, 20);

    const again = await api.request('POST', '/api/config-trials', owner, {
      kind: 'model',
      agentId,
      candidate: 'sonnet',
    });
    assert.equal(again.status, 409, again.text);

    const fable = await api.request('POST', '/api/config-trials', owner, {
      kind: 'model',
      agentId,
      candidate: 'fable-5',
    });
    assert.equal(fable.status, 422, fable.text);

    const noAgent = await api.request('POST', '/api/config-trials', owner, {
      kind: 'connector',
      candidate: 'nothing',
    });
    assert.ok([400, 422].includes(noAgent.status), noAgent.text);

    const approve = await api.request('POST', `/api/config-trials/${trial.id}/approve`, owner, {
      version: trial.version,
    });
    assert.equal(approve.status, 422, approve.text);

    const adopt = await api.request('POST', `/api/config-trials/${trial.id}/adopt`, owner, {
      version: trial.version,
    });
    assert.ok([409, 422].includes(adopt.status), adopt.text);

    const dropped = ok(
      await api.request('POST', `/api/config-trials/${trial.id}/drop`, owner, {
        version: trial.version,
        note: '시험이라 거둔다',
      }),
    );
    assert.equal(dropped.status, 'dropped');
    assert.ok(dropped.decidedAt);

    const twice = await api.request('POST', `/api/config-trials/${trial.id}/drop`, owner, {
      version: dropped.version,
    });
    assert.equal(twice.status, 409, twice.text);
  });
});

describe('도구 설명 견주기', () => {
  // 다른 시험(도구 설명 메뉴 report_progress)과 겹치지 않는 도구
  const TOOL = 'agent_updates';

  test('쓰지 않고 쌓은 콘솔 버전을 후보로 열고, 모양 · 없는 버전 · 쓰는 버전은 422', async () => {
    const saved = ok(
      await api.request('POST', `/api/tool-texts/${TOOL}/revisions`, owner, {
        requestId: randomUUID(),
        description: '견주기 후보 설명: 소식을 받아 다음 일을 고른다',
        input: {},
        note: '견주기 후보',
        version: 0,
        use: false,
      }),
      201,
    );
    assert.equal(saved.revisions, 1);
    assert.equal(saved.source, 'default', '쓰지 않고 쌓으면 쓰는 버전은 그대로');

    const trial = ok(
      await api.request('POST', '/api/config-trials', owner, {
        kind: 'tool_text',
        candidate: `${TOOL}@1`,
        reason: '설명을 짧게 바꿔 견준다',
      }),
      201,
    );
    assert.equal(trial.kind, 'tool_text');
    assert.equal(trial.agentId ?? null, null);

    for (const candidate of [TOOL, `${TOOL}@9`, 'no_such_tool@1']) {
      const bad = await api.request('POST', '/api/config-trials', owner, {
        kind: 'tool_text',
        candidate,
      });
      assert.ok([404, 422].includes(bad.status), `${candidate}: ${bad.text}`);
    }
    const withAgent = await api.request('POST', '/api/config-trials', owner, {
      kind: 'tool_text',
      agentId,
      candidate: `${TOOL}@1`,
    });
    assert.ok([400, 422].includes(withAgent.status), withAgent.text);

    ok(
      await api.request('POST', `/api/config-trials/${trial.id}/drop`, owner, {
        version: trial.version,
        note: '시험이라 거둔다',
      }),
    );
  });
});

describe('바깥 스킬 가져오기', () => {
  test('주소의 SKILL.md가 일 없는 제안이 되고, 관리자가 받아들이면 콘솔 판이 생긴다', async () => {
    const bad = await api.request('POST', '/api/skill-drafts/import', owner, {
      url: 'http://example.com/SKILL.md',
    });
    assert.equal(bad.status, 400, bad.text);

    const missing = await api.request('POST', '/api/skill-drafts/import', owner, {
      url: `${base}/skills/none/SKILL.md`,
    });
    assert.ok(missing.status >= 400, missing.text);

    const draft = ok(
      await api.request('POST', '/api/skill-drafts/import', owner, {
        url: `${base}/skills/tidy/SKILL.md`,
        roles: ['general'],
      }),
      201,
    );
    assert.equal(draft.name, 'tidy-notes');
    assert.equal(draft.status, 'open');
    assert.match(String(draft.note), /^바깥에서 가져온 스킬이에요/, '가져온 스킬의 문구');

    const { drafts } = ok(await api.get('/api/skill-drafts', owner)) as { drafts: Json[] };
    const item = drafts.find((d) => d.id === draft.draft_id) as Json;
    assert.ok(item, '목록에 없다');
    assert.equal(item.task, null);
    assert.equal(item.sourceUrl, `${base}/skills/tidy/SKILL.md`);
    assert.ok(String(item.description).includes('쓴다'));
    assert.ok(item.ownerReason, '바깥 출처는 관리자가 정한다');

    const adopted = ok(
      await api.request('POST', `/api/skill-drafts/${item.id}/adopt`, owner, {
        version: item.version,
      }),
    );
    assert.equal(adopted.status, 'adopted');
    const [skill] = await db.sql`
      SELECT active_revision FROM task.skills WHERE name = 'tidy-notes'`;
    assert.ok(skill?.active_revision, '콘솔 판이 생기지 않았다');
  });
});
