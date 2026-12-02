import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { Database, OutboxWorker } from '../../platform';

// 전달 전 검토 (2026-11-29, 사용자 "대표가 최소한 3번의 검토 이후에 나한테 줘야지"): 만든 것을 내는 회차는
// 기계 검사 · QA → 검토자(짝이 없으면 검토자 역할 에이전트) → 대표 확인을 차례로 통과해야 카드에 "통과"로 실린다.
// 떨어지면 그 문제로 대표에게 다시 맡기고 고친 회차를 처음부터 본다. 대표의 review_rounds까지 고치고, 그래도 남으면
// 남은 문제와 함께 "통과하지 못함"으로 실린다. 관리자에게 테스트를 맡기는 답 · 확인하지 못한 조건은 대표 확인에서 떨어진다.

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 여러 겹 읽는 시험 (모양은 assert가 본다)
type Json = Record<string, any>;

let api: ApiClient;
let owner: TestUser;
let db: Database;
let runner: string;
let worker: OutboxWorker;

const PASS = JSON.stringify({
  verdict: 'pass',
  summary: '조건을 채움',
  checklist: [{ item: '보고서', score: 5, ok: true, note: '파일을 열어 봄' }],
  fixes: [],
  skip: [],
});
const FIX = JSON.stringify({
  verdict: 'fix',
  summary: '요약이 빠짐',
  checklist: [{ item: '보고서', score: 2, ok: false, note: '요약 없음' }],
  fixes: ['첫 쪽에 요약을 넣는다'],
  skip: [],
});

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

async function drain(): Promise<void> {
  for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
}

async function tool(token: string, name: string, args: Json = {}): Promise<Json> {
  const res = await api.mcp(token, 'tools/call', { name, arguments: args });
  assert.equal(res.status, 200, res.text);
  const result = res.json().result as { isError?: boolean; structuredContent?: Json };
  assert.ok(!result.isError, JSON.stringify(result));
  return result.structuredContent ?? {};
}

const open = async (message: string, more: Json = {}) =>
  ok(
    await api.request('POST', '/api/chats', owner, { requestId: randomUUID(), message, ...more }),
    201,
  );
const lead = async (): Promise<Json> => ok(await api.get('/api/agents/lead', owner)).lead;
const detail = async (id: string) => ok(await api.get(`/api/chats/${id}`, owner));
const rounds = async (n: number) => {
  const boss = await lead();
  return api.request('PATCH', `/api/agents/${boss.id}`, owner, {
    reviewRounds: n,
    version: boss.version,
  });
};

/** 이 대화의 일 하나를 빌린다: turn 회차(고친 회차 포함) · review 검토 · accept 대표 확인 */
async function job(chatId: string, kind: 'turn' | 'review' | 'accept'): Promise<Json> {
  const { jobs } = (await tool(runner, 'next_jobs', { limit: 5 })) as { jobs: Json[] };
  const found = jobs.find((j) => {
    const chat = j.task.payload.chat as Json | undefined;
    if (chat?.chatId !== chatId) return false;
    if (kind === 'accept') return chat.accept === true;
    if (kind === 'review') return chat.review === true && chat.accept !== true;
    return chat.review !== true;
  });
  assert.ok(found, `${kind} 일이 빌려지지 않았다: ${jobs.map((j) => j.task.title).join(', ')}`);
  return found;
}

/** 일이 만든 결과물 (러너가 올린 것처럼 실행에 묶어 넣는다) */
async function made(on: Json, name: string): Promise<void> {
  const [run] = await db.sql`SELECT id, space_id FROM task.task_runs WHERE task_id = ${on.task.id}`;
  await db.sql`
    INSERT INTO task.outputs (space_id, task_id, run_id, name, kind, mime, size_bytes, blob_hash)
    VALUES (${run?.space_id}, ${on.task.id}, ${run?.id}, ${name}, 'document', 'text/html', 10, ${'c'.repeat(64)})`;
}

const done = async (on: Json, text: string, checks?: Json[]) => {
  await tool(runner, 'submit_result', {
    task_id: on.task.id,
    request_id: randomUUID(),
    status: 'done',
    result: { text, ...(checks ? { checks } : {}) },
  });
  await drain();
};

/** 받을 것 file의 회차 하나를 끝낸다 (보고서 하나를 만들고 답) */
async function turnDone(chatId: string, answer = '보고서를 만들었어요', checks?: Json[]) {
  const turn = await job(chatId, 'turn');
  await made(turn, 'report.html');
  await done(turn, answer, checks);
  return turn;
}

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  db = api.service(Database);
  worker = api.service(OutboxWorker);
  const { version } = (await api.get('/api/space')).json() as { version: number };
  await api.request('PUT', '/api/space', owner, { name: '검토', siteUrl: api.baseUrl, version });
  runner = await api.connectDevice(owner, 'gate-runner');
  const { devices } = ok(await api.get('/api/devices', owner)) as { devices: Json[] };
  const device = devices.find((d) => d.name === 'gate-runner') as Json;
  ok(
    await api.request('PATCH', `/api/devices/${device.id}`, owner, {
      scopes: [...device.scopes, 'run'],
      version: device.version,
    }),
  );
  await open('대표를 만드는 첫 대화');
  // 대표의 검토자 짝은 떼고(같은 AI 도구라 짝이 되지 못한다) 검토자 역할 에이전트를 쓴다. 앞 파일이 멈췄을 수 있어 다시 켠다
  const boss = await lead();
  await api.request('PATCH', `/api/agents/${boss.id}`, owner, {
    reviewerId: null,
    version: boss.version,
  });
  await db.sql`UPDATE task.agents SET status = 'active' WHERE preset = 'reviewer'`;
});

after(async () => {
  await db.sql`DELETE FROM task.outputs WHERE blob_hash = ${'c'.repeat(64)}`;
  await api.close();
});

beforeEach(async () => {
  await db.sql`
    UPDATE task.tasks SET status = 'cancelled', lease_until = NULL, wait_reason = NULL, wait_until = NULL
    WHERE status IN ('queued', 'running', 'waiting')`;
  ok(await rounds(3));
});

describe('전달 전 검토', () => {
  test('차례로: 회차가 끝나면 카드 전에 검토자 → 대표 확인이 돌고, 셋 다 통과해야 "통과" 카드', async () => {
    const chat = await open('보고서 만들어 줘', { deliver: 'file' });
    await turnDone(chat.id);
    assert.equal((await detail(chat.id)).card, null, '검토 전에는 카드가 없다');
    const review = await job(chat.id, 'review');
    const reviewer = (ok(await api.get('/api/agents', owner)).agents as Json[]).find(
      (a) => a.id === review.agent.id,
    );
    assert.equal(reviewer?.preset, 'reviewer', '짝이 없으면 검토자 역할 에이전트');
    await done(review, PASS);
    assert.equal((await detail(chat.id)).card, null, '대표 확인 전에도 카드가 없다');
    const accept = await job(chat.id, 'accept');
    assert.equal(accept.agent.id, (await lead()).id, '대표 확인은 대표가');
    assert.match(
      accept.instruction,
      /# 대표 확인[\s\S]*## 2단계 검토자의 판정\n- 판정: 그대로 승인/,
    );
    await done(accept, PASS);
    const { card } = await detail(chat.id);
    assert.ok(card, '셋 다 통과하면 카드');
    assert.deepEqual([card.gate.passed, card.gate.stopped], [true, null]);
    assert.deepEqual(
      card.gate.rounds.map((r: Json[]) => r.map((s) => `${s.stage}:${s.ok}`)),
      [['qa:true', 'review:true', 'accept:true']],
    );
  });

  test('검토자가 고칠 것을 남기면 고쳐서 처음부터: 두 번째 검토에서 통과', async () => {
    const chat = await open('보고서 만들어 줘', { deliver: 'file' });
    await turnDone(chat.id);
    await done(await job(chat.id, 'review'), FIX);
    const fix = await job(chat.id, 'turn');
    assert.equal(fix.task.payload.chat.fixBy, 'review');
    assert.match(
      fix.instruction,
      /^## 전달 전 검토에서 떨어졌어요: 검토자 \(고치기 1\/3\)[\s\S]*첫 쪽에 요약을 넣는다/,
    );
    assert.match(fix.task.title, /전달 전 검토 1: 검토자 고칠 것 1개/);
    await made(fix, 'report.html');
    await done(fix, '요약을 넣었어요');
    await done(await job(chat.id, 'review'), PASS);
    await done(await job(chat.id, 'accept'), PASS);
    const { card } = await detail(chat.id);
    assert.equal(card.gate.passed, true);
    assert.deepEqual(
      card.gate.rounds.map((r: Json[]) => r.map((s) => `${s.stage}:${s.ok}`)),
      [
        ['qa:true', 'review:false'],
        ['qa:true', 'review:true', 'accept:true'],
      ],
    );
    assert.deepEqual(card.gate.rounds[0][1].notes, ['첫 쪽에 요약을 넣는다']);
  });

  test('기계 검사 · QA가 떨어지면 검토자를 부르지 않고 바로 고친다', async () => {
    const chat = await open('앱 고쳐 줘', { deliver: 'file' });
    await turnDone(chat.id, '고쳤어요', [
      { name: '앱 QA', ok: false, how: '삭제 버튼이 동작하지 않음', retried: true },
    ]);
    const fix = await job(chat.id, 'turn');
    assert.equal(fix.task.payload.chat.fixBy, 'qa');
    assert.deepEqual(fix.task.payload.chat.gate, [
      { stage: 'qa', ok: false, notes: ['앱 QA: 삭제 버튼이 동작하지 않음'], score: null },
    ]);
    assert.match(fix.instruction, /기계 검사 · QA[\s\S]*- 앱 QA: 삭제 버튼이 동작하지 않음/);
  });

  test('관리자에게 테스트를 맡긴 답 · 확인하지 못한 조건은 대표 확인에서 떨어지고, 한도에 닿으면 "통과하지 못함" 카드', async () => {
    ok(await rounds(1));
    const chat = await open('삭제 기능 고쳐 줘', { deliver: 'file' });
    await turnDone(
      chat.id,
      '삭제 기능을 고쳤습니다. 실제로 지워지는지 확인하지 못했습니다. 새로고침해서 삭제해 보시고 알려 주세요',
    );
    await done(await job(chat.id, 'review'), PASS);
    // 대표가 통과라고 적어도 답이 관리자에게 테스트를 맡기면 서버가 떨어뜨린다
    await done(await job(chat.id, 'accept'), PASS);
    const fix = await job(chat.id, 'turn');
    assert.equal(fix.task.payload.chat.fixBy, 'accept');
    assert.match(fix.instruction, /대표 확인 \(고치기 1\/1\)[\s\S]*관리자에게 테스트를 맡김/);
    await made(fix, 'report.html');
    await done(fix, '삭제 기능을 고쳤어요');
    await done(await job(chat.id, 'review'), PASS);
    const unverified = JSON.stringify({
      verdict: 'pass',
      summary: '대체로 됨',
      checklist: [{ item: '삭제가 된다', score: 4, ok: true, note: '확인하지 못함: QA에 없음' }],
    });
    await done(await job(chat.id, 'accept'), unverified);
    const { card } = await detail(chat.id);
    assert.ok(card, '한도에 닿으면 카드로 넘긴다');
    assert.deepEqual([card.gate.passed, card.gate.stopped], [false, 'rounds']);
    const last = card.gate.rounds.at(-1) as Json[];
    assert.deepEqual(
      last.map((s) => `${s.stage}:${s.ok}`),
      ['qa:true', 'review:true', 'accept:false'],
    );
    assert.match(last[2]?.notes.join('\n'), /삭제가 된다: 확인하지 못함/);
  });

  test('짧은 답(answer)인 회차는 검토 없이 카드', async () => {
    const chat = await open('정리해서 알려 줘', { deliver: 'answer' });
    await turnDone(chat.id, '정리했어요');
    const { card } = await detail(chat.id);
    assert.ok(card);
    assert.equal(card.gate, null);
    const { jobs } = (await tool(runner, 'next_jobs', { limit: 5 })) as { jobs: Json[] };
    assert.equal(jobs.filter((j) => j.task.payload.chat?.chatId === chat.id).length, 0);
  });

  test('고치는 횟수: 관리자는 1~5로 바꾸고, 대표는 propose_setting review로 제안해 승인 뒤 바뀐다', async () => {
    assert.equal((await rounds(6)).status, 422, '1~5번 (AgentLead.rounds)');
    assert.equal((await rounds(0)).status, 400);
    ok(await rounds(2));
    assert.equal((await lead()).reviewRounds, 2);
    const chat = await open('검토 횟수를 4번으로 해 줘');
    const turn = await job(chat.id, 'turn');
    const token = String(turn.run_token);
    const now = (await tool(token, 'get_settings', { kind: 'review' })).review as Json;
    assert.equal(now.review_rounds_max, 2);
    const wrong = await api.mcp(token, 'tools/call', {
      name: 'propose_setting',
      arguments: {
        request_id: randomUUID(),
        setting: 'review',
        op: 'edit',
        version: now.version,
        fields: { review_rounds_max: 9 },
        note: '범위 밖',
      },
    });
    assert.equal((wrong.json() as Json).result.isError, true, '미리 해 보기가 범위를 막는다');
    const proposed = await tool(token, 'propose_setting', {
      request_id: randomUUID(),
      setting: 'review',
      op: 'edit',
      version: now.version,
      fields: { review_rounds_max: 4 },
      note: '관리자가 4번을 원함',
    });
    assert.equal(proposed.status, 'pending');
    assert.equal((await lead()).reviewRounds, 2, '승인 전에는 그대로');
    // 승인을 기다리는 회차도 카드 전에 전달 전 검토를 지난다 (설정 바꾸기도 만든 것이다. 떨어져도 고치지는 못한다)
    await drain();
    await done(await job(chat.id, 'review'), PASS);
    await done(await job(chat.id, 'accept'), PASS);
    const { card } = await detail(chat.id);
    assert.equal(card.gate.passed, true);
    ok(
      await api.request('POST', `/api/approvals/${card.id}/decide`, owner, {
        version: card.version,
        decision: 'approve',
      }),
    );
    await drain();
    assert.equal((await lead()).reviewRounds, 4);
  });
});
