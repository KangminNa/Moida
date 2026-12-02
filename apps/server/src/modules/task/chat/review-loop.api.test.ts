import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, describe, test } from 'node:test';
import { ApiClient, type ApiResult, TestUser } from '../../../testing/api-client';
import { Database, OutboxWorker } from '../../platform';

// 검토 루프 하나 (Moda 2 S4a, 2026-12-02 C안. 그 전 전달 전 검토 2026-11-29): 실을 것이 있거나 받을 것이 빠진 회차는
// 기계 검사 → 검토 점수(짝이 없으면 검토 에이전트) → Moda 판단을 차례로 통과해야 카드에 "통과"로 실린다.
// 떨어지면 그 문제로 대표에게 다시 맡기고 고친 회차를 처음부터 본다. 대표의 review_rounds까지 고치고, 그래도 남으면
// 남은 문제와 함께 "통과하지 못함"으로 실린다 (실을 것이 없으면 대화에 한 줄). 관리자에게 테스트를 맡기는 답 ·
// 확인하지 못한 조건은 Moda 판단에서 떨어진다. 검수 승인을 켜면 통과한 앱 안의 공개는 검토자가 승인한다 (원칙 7의 예외).
// 고치는 횟수는 관리자 · Moda가 바꾼다 (Moda는 승인 없이 바꾸고 알린다, D1)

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

describe('검토 루프', () => {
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
    assert.match(accept.instruction, /# Moda 판단[\s\S]*## 2단계 검토 점수\n- 판정: 그대로 승인/);
    assert.match(review.instruction, /# 결과 검토 \(검토 루프 2단계\)/);
    assert.doesNotMatch(
      review.instruction,
      /검수 승인/,
      '검수 승인이 꺼져 있으면 바로 공개된다는 말이 없다',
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
      /^## 검토 루프에서 떨어졌어요: 검토 점수 \(고치기 1\/3\)[\s\S]*첫 쪽에 요약을 넣는다/,
    );
    assert.match(fix.task.title, /검토 루프 1: 검토 점수 고칠 것 1개/);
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

  test('기계 검사가 떨어지면 검토자를 부르지 않고 바로 고친다', async () => {
    const chat = await open('앱 고쳐 줘', { deliver: 'file' });
    await turnDone(chat.id, '고쳤어요', [
      { name: '앱 QA', ok: false, how: '삭제 버튼이 동작하지 않음', retried: true },
    ]);
    const fix = await job(chat.id, 'turn');
    assert.equal(fix.task.payload.chat.fixBy, 'qa');
    assert.deepEqual(fix.task.payload.chat.gate, [
      { stage: 'qa', ok: false, notes: ['앱 QA: 삭제 버튼이 동작하지 않음'], score: null },
    ]);
    assert.match(fix.instruction, /기계 검사[\s\S]*- 앱 QA: 삭제 버튼이 동작하지 않음/);
  });

  test('받을 것이 빠지면 1단계에서 고치고, 한도에 닿아도 실을 것이 없으면 카드 없이 대화에 한 줄', async () => {
    ok(await rounds(1));
    const chat = await open('보고서 만들어 줘', { deliver: 'file' });
    await done(await job(chat.id, 'turn'), '못 만들었어요');
    const fix = await job(chat.id, 'turn');
    assert.equal(fix.task.payload.chat.fixBy, 'qa');
    assert.match(fix.task.title, /검토 루프 1: 기계 검사 고칠 것 1개 \(고치기 1\/1\)/);
    assert.match(fix.instruction, /받을 것\([^)]+\)이 결과에 없음/);
    await done(fix, '그래도 못 만들었어요');
    assert.equal((await detail(chat.id)).card, null, '실을 것이 없으면 카드가 없다');
    const lines = await db.sql`
      SELECT text FROM task.chat_updates WHERE chat_id = ${chat.id} AND kind = 'review'`;
    assert.equal(lines.length, 1);
    assert.match(String(lines[0]?.text), /^검토 루프를 통과하지 못했어요: 받을 것/);
    await drain();
    const again = await db.sql`
      SELECT count(*)::int AS n FROM task.chat_updates WHERE chat_id = ${chat.id} AND kind = 'review'`;
    assert.equal(again[0]?.n, 1, '한 번만');
  });

  test('관리자에게 테스트를 맡긴 답 · 확인하지 못한 조건은 Moda 판단에서 떨어지고, 한도에 닿으면 "통과하지 못함" 카드', async () => {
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
    assert.match(fix.instruction, /Moda 판단 \(고치기 1\/1\)[\s\S]*관리자에게 테스트를 맡김/);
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

  test('Moda가 그만(stop)이라고 하면 고치지 않고 "통과하지 못함" 카드, 방법 바꾸기(replan)면 다른 방법으로 다시', async () => {
    const chat = await open('보고서 만들어 줘', { deliver: 'file' });
    await turnDone(chat.id);
    await done(await job(chat.id, 'review'), PASS);
    await done(
      await job(chat.id, 'accept'),
      JSON.stringify({ ...JSON.parse(FIX), next: 'replan' }),
    );
    const fix = await job(chat.id, 'turn');
    assert.equal(fix.task.payload.chat.replan, true);
    assert.match(fix.instruction, /### 방법을 바꿔요/);
    assert.match(fix.task.title, /방법을 바꿔/);
    await made(fix, 'report.html');
    await done(fix, '다른 방법으로 만들었어요');
    await done(await job(chat.id, 'review'), PASS);
    await done(
      await job(chat.id, 'accept'),
      JSON.stringify({ ...JSON.parse(FIX), summary: '관리자의 자료가 있어야 해요', next: 'stop' }),
    );
    const { card } = await detail(chat.id);
    assert.deepEqual([card.gate.passed, card.gate.stopped], [false, 'stopped']);
  });

  test('짧은 답만 낸 회차는 루프도 카드도 없다', async () => {
    const chat = await open('정리해서 알려 줘', { deliver: 'answer' });
    await done(await job(chat.id, 'turn'), '정리했어요');
    assert.equal((await detail(chat.id)).card, null);
    const { jobs } = (await tool(runner, 'next_jobs', { limit: 5 })) as { jobs: Json[] };
    assert.equal(jobs.filter((j) => j.task.payload.chat?.chatId === chat.id).length, 0);
  });

  test('검수 승인을 켜면: 루프를 통과한 글 공개는 검토자가 승인하고 카드에 싣지 않는다', async () => {
    const pair = ok(
      await api.request('POST', '/api/agents', owner, {
        requestId: randomUUID(),
        name: `짝 ${randomUUID().slice(0, 6)}`,
        tool: 'codex',
      }),
      201,
    );
    const boss = await lead();
    ok(
      await api.request('PATCH', `/api/agents/${boss.id}`, owner, {
        reviewerId: pair.id,
        reviewerApproves: true,
        version: boss.version,
      }),
    );
    try {
      const chat = await open('글 하나 써서 공개해 줘');
      const turn = await job(chat.id, 'turn');
      const menu = ok(
        await api.request('POST', '/api/menus', owner, {
          requestId: randomUUID(),
          appId: await api.blogApp(owner),
          kind: 'posts',
          name: `루프 글 ${randomUUID().slice(0, 6)}`,
        }),
        201,
      );
      const saved = await tool(turn.run_token, 'blog_save_draft', {
        request_id: randomUUID(),
        title: '루프를 지날 글',
        body_md: '본문',
        menu_id: menu.id,
      });
      const asked = await tool(turn.run_token, 'blog_post_publish', {
        request_id: randomUUID(),
        post_id: saved.post_id,
        note: '공개해도 될까요',
      });
      await drain();
      const review = await job(chat.id, 'review');
      assert.equal(review.agent.id, pair.id, '검토는 대표의 짝이');
      assert.match(review.instruction, /바로 공개된다 \(검수 승인\)[\s\S]*## 공개할 글\n- 글 id/);
      assert.ok(
        (review.task.payload.refs as Json[]).some((r) => r.id === saved.post_id),
        '검토 일은 그 글을 읽는다',
      );
      await done(review, PASS);
      await done(await job(chat.id, 'accept'), PASS);
      const [row] = await db.sql`
        SELECT status, decided_by, agent_decided, card_id FROM task.approvals WHERE id = ${asked.approval_id}`;
      assert.deepEqual(
        [row?.status, row?.decided_by, row?.agent_decided, row?.card_id],
        ['approved', pair.id, true, null],
      );
      assert.equal((await detail(chat.id)).card, null, '실을 것이 남지 않으면 카드가 없다');
      const [left] = await db.sql`SELECT status FROM task.tasks WHERE id = ${turn.task.id}`;
      assert.notEqual(left?.status, 'waiting', '승인을 기다리던 회차가 이어진다');
    } finally {
      const now = await lead();
      await api.request('PATCH', `/api/agents/${now.id}`, owner, {
        reviewerId: null,
        version: now.version,
      });
      await db.sql`UPDATE task.agents SET deleted_at = now() WHERE id = ${pair.id}`;
    }
  });

  test('고치는 횟수: 관리자는 1~5로 바꾸고, Moda는 task_lead_review_rounds로 승인 없이 바꾸고 알린다', async () => {
    assert.equal((await rounds(6)).status, 422, '1~5번 (AgentLead.rounds)');
    assert.equal((await rounds(0)).status, 400);
    ok(await rounds(2));
    assert.equal((await lead()).reviewRounds, 2);
    const chat = await open('검토 횟수를 4번으로 해 줘');
    const turn = await job(chat.id, 'turn');
    const token = String(turn.run_token);
    const wrong = await api.mcp(token, 'tools/call', {
      name: 'task_lead_review_rounds',
      arguments: { rounds: 9 },
    });
    assert.equal((wrong.json() as Json).result.isError, true, '1~5번');
    const tuned = await tool(token, 'task_lead_review_rounds', { rounds: 4 });
    assert.deepEqual([tuned.review_rounds, tuned.before], [4, 2]);
    assert.equal((await lead()).reviewRounds, 4, '승인 없이 바로');
    const { notifications } = ok(await api.get('/api/notifications', owner)) as {
      notifications: Json[];
    };
    const tunedNote = notifications.find((n) => n.kind === 'task.lead.tuned');
    assert.match(String(tunedNote?.title), /2번에서 4번으로/);
    // 대표가 아닌 에이전트의 일은 바꾸지 못한다
    await made(turn, 'report.html');
    await done(turn, '바꿨어요');
    const review = await job(chat.id, 'review');
    const other = await api.mcp(String(review.run_token), 'tools/call', {
      name: 'task_lead_review_rounds',
      arguments: { rounds: 1 },
    });
    assert.equal((other.json() as Json).result.isError, true, '검토 에이전트는 못 바꾼다');
    assert.equal((await lead()).reviewRounds, 4);
    ok(await rounds(3));
  });
});
