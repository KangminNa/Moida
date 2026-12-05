import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, describe, test } from 'node:test';
import { Database, OutboxWorker } from '../modules/platform';
import { SearchLoopJob } from '../modules/search';
import { ApiClient, type ApiResult, TestUser } from './api-client';
import { SearchSite } from './search-site';

// 발전 루프 (docs/검색.md 13c): 공간마다 하루 한 번 판정 일(search_judge) → 제안 일(search_tune) → 도움 세기(credit).
// 일은 Moda 에이전트에게 가고(task.task.requested), 작업 토큰은 자기 도구만 보며 그 루프 일 하나만 읽는다.
// 판정은 표본 안의 (질문, 카드)만(422 outside_batch), 제안은 AI 견주기 · 골든 후보로만 남는다(반영은 관리자).
// 관리자는 성적판을 보고 오늘 일을 바로 돌릴 수 있다(같은 날 두 번은 409 already_ran)

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let db: Database;
let worker: OutboxWorker;
let loop: SearchLoopJob;
let runner: string;
const tag = `루프${randomUUID().slice(0, 6)}`;
let cardId = '';
let key = '';

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function tool(token: string, name: string, args: Json = {}) {
  const res = await api.mcp(token, 'tools/call', { name, arguments: args });
  assert.equal(res.status, 200, res.text);
  const result = res.json().result as Json;
  return result.isError
    ? { ok: false, body: JSON.parse(result.content?.[0]?.text ?? '{}') as Json }
    : { ok: true, body: (result.structuredContent ?? {}) as Json };
}

async function drain(): Promise<void> {
  for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
}

/** 루프 일의 task를 러너가 빌린다 (요청 id search-<종류>:<루프 일>) */
async function lease(kind: 'judge' | 'tune', runId: string): Promise<string> {
  await drain();
  const rows = await db.sql<{ id: string }[]>`
    SELECT id FROM task.tasks WHERE request_id = ${`search-${kind}:${runId}`}`;
  assert.equal(rows.length, 1, `${kind} 일이 하나`);
  const taskId = String(rows[0]?.id);
  for (let i = 0; i < 20; i++) {
    const { body } = await tool(runner, 'next_jobs', { tools: ['claude'], own_logins: ['claude'] });
    const job = (body.jobs as Json[]).find((j) => (j.task as Json).id === taskId);
    if (job) return String(job.run_token);
  }
  throw new Error(`${kind} 일을 빌리지 못했어요`);
}

const board = async () => ok(await api.get('/api/search/loop', owner));
const runOf = async (kind: string) =>
  ((await board()).runs as Json[]).find((r) => r.kind === kind) ?? null;

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  db = api.service(Database);
  worker = api.service(OutboxWorker);
  loop = api.service(SearchLoopJob);
  // 작업 토큰의 MCP 주소는 사이트 주소로 만든다 (없으면 422)
  await SearchSite.open(api, owner);
  runner = String(
    ok(
      await api.request('POST', '/api/devices/runner', owner, {
        requestId: randomUUID(),
        name: 'search-loop-runner',
      }),
      201,
    ).token,
  );
  // 다른 시험이 남긴 오늘 루프 일 · 열린 견주기 · 일이 이 시험을 가리지 않게
  await db.sql`DELETE FROM search.loop_runs`;
  await db.sql`UPDATE search.trials SET status = 'dropped', decided_at = now()
    WHERE status IN ('comparing', 'piloting', 'won')`;
  await db.sql`
    UPDATE task.tasks SET status = 'cancelled', lease_until = NULL, wait_reason = NULL, wait_until = NULL
    WHERE status IN ('queued', 'running', 'waiting')`;
  const made = ok(
    await api.request('POST', '/api/cards', owner, {
      requestId: randomUUID(),
      kind: 'event',
      category: '축제',
      title: `${tag} 불꽃 축제`,
      line: '강가에서 저녁에 열려요',
      url: 'https://example.org/loop',
      sourceName: '시험',
    }),
    201,
  );
  cardId = String(made.card.id);
  key = String(ok(await api.get(`/api/search?q=${encodeURIComponent(`${tag} 축제`)}`, owner)).key);
});

after(async () => {
  await api.close();
});

describe('검색 발전 루프', () => {
  let judgeRun = '';

  test('관리자만: 방문자는 성적판 · 바로 돌리기가 막힌다', async () => {
    assert.ok([401, 403].includes((await api.get('/api/search/loop', TestUser.visitor)).status));
    const res = await api.request('POST', '/api/search/loop/run', TestUser.visitor, {
      kind: 'judge',
    });
    assert.ok([401, 403].includes(res.status), res.text);
  });

  test('판정 일을 바로 연다: 표본이 있고, 같은 날 두 번은 409', async () => {
    const run = ok(
      await api.request('POST', '/api/search/loop/run', owner, { kind: 'judge' }),
      201,
    );
    assert.equal(run.status, 'open');
    assert.ok(run.keys >= 1);
    judgeRun = String(run.id);
    const again = await api.request('POST', '/api/search/loop/run', owner, { kind: 'judge' });
    assert.equal(again.status, 409, again.text);
    assert.equal(again.json().reason, 'already_ran');
    const wrong = await api.request('POST', '/api/search/loop/run', owner, { kind: 'credit' });
    assert.equal(wrong.status, 400, wrong.text);
  });

  test('판정 일의 작업 토큰: 두 도구만, 그 표본 안의 카드만 판정한다', async () => {
    const token = await lease('judge', judgeRun);
    const listed = await api.mcp(token, 'tools/list');
    const names = ((listed.json().result as Json).tools as Json[]).map((t) => t.name).sort();
    assert.deepEqual(names, ['save_judgments', 'search_judge_batch']);
    assert.equal((await tool(token, 'search_judge_batch', { run_id: randomUUID() })).ok, false);
    const batch = await tool(token, 'search_judge_batch', { run_id: judgeRun });
    assert.ok(batch.ok, JSON.stringify(batch.body));
    const line = (batch.body.queries as Json[]).find((q) => q.key === key);
    assert.ok(line, '검색한 질문이 표본에 있다');
    const card = (line.cards as Json[]).find((c) => c.id === cardId);
    assert.ok(card);
    assert.ok(!('url' in card), '주소는 싣지 않는다');

    const outside = await tool(token, 'save_judgments', {
      run_id: judgeRun,
      items: [{ key, card_id: randomUUID(), grade: 2 }],
    });
    assert.equal(outside.ok, false);
    assert.equal(outside.body.reason, 'outside_batch');
    const saved = await tool(token, 'save_judgments', {
      run_id: judgeRun,
      items: [{ key, card_id: cardId, grade: 2 }],
    });
    assert.ok(saved.ok, JSON.stringify(saved.body));
    assert.equal(saved.body.saved, 1);
    const one = ok(
      await api.get(`/api/search/judgments/key?key=${encodeURIComponent(key)}`, owner),
    );
    assert.equal((one.cards as Json[]).find((c) => c.id === cardId)?.ai, 2);
  });

  test('루프가 판정 일을 닫고(30분이 지나면) 제안 일을 연다', async () => {
    await db.sql`UPDATE search.loop_runs SET created_at = now() - interval '31 minutes'
      WHERE id = ${judgeRun}`;
    await loop.run();
    const judge = await runOf('judge');
    assert.equal(judge?.status, 'done');
    assert.equal((judge?.result as Json | undefined)?.judged, 1);
    const tune = await runOf('tune');
    assert.equal(tune?.status, 'open');
    const credit = await runOf('credit');
    assert.equal(credit?.status, 'done', '판정이 생긴 날은 도움을 센다');
  });

  test('제안 일: 견주기 · 골든 후보만 남기고, 관리자 규칙은 내리지 못한다', async () => {
    const tune = await runOf('tune');
    const runId = String(tune?.id);
    const token = await lease('tune', runId);
    const listed = await api.mcp(token, 'tools/list');
    const names = ((listed.json().result as Json).tools as Json[]).map((t) => t.name).sort();
    assert.deepEqual(names, ['propose_golden', 'propose_search_trial', 'search_tune_batch']);
    const material = await tool(token, 'search_tune_batch', { run_id: runId });
    assert.ok(material.ok, JSON.stringify(material.body));

    const ownerRule = ok(
      await api.request('POST', '/api/search/rules', owner, {
        requestId: randomUUID(),
        kind: 'synonym',
        term: `${tag}관리자`,
        value: { words: ['행사'] },
      }),
      201,
    );
    const touch = await tool(token, 'propose_search_trial', {
      run_id: runId,
      retire_rule_ids: [ownerRule.id],
      why: '관리자 규칙 내리기',
    });
    assert.equal(touch.ok, false);
    assert.equal(touch.body.reason, 'owner_rule');

    const trial = await tool(token, 'propose_search_trial', {
      run_id: runId,
      add_rules: [{ kind: 'synonym', term: `${tag}축제`, value: { words: ['페스티벌'] } }],
      why: '축제를 페스티벌로도',
    });
    assert.ok(trial.ok, JSON.stringify(trial.body));
    assert.equal(trial.body.createdBy, 'ai');
    assert.equal(trial.body.skipPilot, false);

    const golden = await tool(token, 'propose_golden', {
      run_id: runId,
      q: `${tag} 축제`,
      must: [cardId],
    });
    assert.ok(golden.ok, JSON.stringify(golden.body));
    assert.equal(golden.body.status, 'candidate', 'AI의 골든 질문은 후보');

    await loop.run();
    assert.equal((await runOf('tune'))?.status, 'done');
    const after_ = ok(await api.get(`/api/search/trials/${trial.body.id}`, owner));
    assert.ok(['piloting', 'lost'].includes(after_.status), after_.status);
    assert.ok(after_.compare, '루프가 견주어 본다');
  });

  test('끝나지 않은 견주기가 있으면 제안 일을 바로 돌릴 수 없다 (409 trial_open)', async () => {
    await db.sql`UPDATE search.trials SET status = 'dropped', decided_at = now()
      WHERE status IN ('comparing', 'piloting', 'won')`;
    await db.sql`DELETE FROM search.loop_runs WHERE kind = 'tune'`;
    const trial = ok(
      await api.request('POST', '/api/search/trials', owner, {
        requestId: randomUUID(),
        addRules: [{ kind: 'synonym', term: `${tag}열림`, value: { words: ['행사'] } }],
        retireRuleIds: [],
        why: '열린 견주기',
      }),
      201,
    );
    const res = await api.request('POST', '/api/search/loop/run', owner, { kind: 'tune' });
    assert.equal(res.status, 409, res.text);
    assert.equal(res.json().reason, 'trial_open');
    ok(
      await api.request('POST', `/api/search/trials/${trial.id}/drop`, owner, {
        version: trial.version,
      }),
    );
  });
});
