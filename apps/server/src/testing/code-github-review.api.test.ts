import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { ServerRunnerPolicy } from '../modules/account';
import { OutboxWorker, PluginRegistry } from '../modules/platform';
import { ApiClient, type TestUser } from './api-client';

// AI PR 검토 (K3b-2, docs/코드작업.md 9장): 머지 승인이 올라오면 code_review 일이 열리고, 코드 검토 에이전트가
// code_pr_read로 읽고 code_pr_verdict로 판정한다. fix면 기다리는 승인을 수정 요청으로 돌려보내 같은 코드 일이 다시 하고,
// pass나 회차가 끝나면 승인 카드(GET pulls/:id의 review)에 남는다. 켠 저장소만 서버가 GitHub에 COMMENT로 옮긴다.
// GitHub는 테스트용 REST(plugins/code-github/server/fake-forge.ts)

type Json = Record<string, unknown>;
const BASE = '/api/p/code-github';
const TOKEN = 'github_test_only_review_0123456789';
const SHA = (n: number) => n.toString(16).padStart(40, 'b');

let api: ApiClient;
let owner: TestUser;
let runner: string;
let slot: string;
let agentId: string;

interface FakeForge {
  url: string;
  pulls: Map<number, { sha: string; merged: boolean }>;
  diffs: Map<number, string>;
  files: Map<number, Json[]>;
  reviews: [number, Json][];
  comments: Map<number, [number, string]>;
  rejectLines: boolean;
  start(): Promise<string>;
  stop(): Promise<void>;
}
let forge: FakeForge;

const ok = (res: { status: number; text: string; json(): unknown }, status = 200): Json => {
  assert.equal(res.status, status, res.text);
  return res.json() as Json;
};
const drain = async () => {
  const worker = api.service(OutboxWorker);
  for (let i = 0; i < 200 && (await worker.tick()) > 0; i++);
};

async function tool(token: string, name: string, args: Json = {}) {
  const res = await api.mcp(token, 'tools/call', { name, arguments: args });
  assert.equal(res.status, 200, res.text);
  const result = res.json().result as {
    isError?: boolean;
    content: { text: string }[];
    structuredContent?: Json;
  };
  return result.isError
    ? { ok: false, body: JSON.parse(result.content[0]?.text ?? '{}') as Json }
    : { ok: true, body: result.structuredContent ?? {} };
}

/** 이 러너 기기가 조건에 맞는 일을 빌릴 때까지 (같은 DB의 다른 일이 먼저 올 수 있다) */
async function lease(token: string, match: (job: Json) => boolean): Promise<Json> {
  for (let round = 0; round < 30; round++) {
    // 검토 일은 원래 일과 다른 엔진으로 갈 수 있다 (ReviewEngine): 세 엔진 모두 받는다
    const next = await tool(token, 'next_jobs', {
      wait_seconds: 0,
      limit: 10,
      tools: ['claude', 'codex', 'gemini'],
      own_logins: ['claude', 'codex', 'gemini'],
    });
    const job = (next.body.jobs as Json[] | undefined)?.find(match);
    if (job) return job;
  }
  throw new Error('빌린 일이 없다');
}

async function runJob(name: string): Promise<void> {
  const registry = api.service(PluginRegistry as unknown as new () => PluginRegistry);
  const job = registry.jobs().find((j) => j.plugin === 'code-github' && j.job.name === name);
  assert.ok(job, `반복 작업 ${name}이 등록됐다`);
  await api.service(OutboxWorker).runJob(job);
  await drain();
}

/** 저장소 하나와 그 코드 일, 칸 러너가 빌린 것 */
async function codeJob(reviewPost = false) {
  const name = `rv-${randomUUID().slice(0, 8)}`;
  const repo = ok(
    await api.request('POST', `${BASE}/repos`, owner, {
      name,
      url: `https://github.com/me/${name}`,
      base: 'main',
    }),
  );
  if (reviewPost)
    ok(
      await api.request('PATCH', `${BASE}/repos/${repo.id}`, owner, {
        version: repo.version,
        reviewPost: true,
      }),
    );
  const instruction = `로그인 버튼 문구를 고쳐 주세요 ${randomUUID()}`;
  ok(
    await api.request('POST', `${BASE}/repos/${repo.id}/tasks`, owner, {
      requestId: randomUUID(),
      instruction,
      paths: ['src'],
      agentId,
    }),
  );
  await drain();
  const job = await lease(slot, (j) => String((j.task as Json).title).includes(name));
  return { repo, name, instruction, taskId: String((job.task as Json).id), job };
}

/** 칸 러너가 PR을 (다시) 올리고 그 판으로 머지 승인을 올린다. 검토 일이 열린다 */
async function openPull(
  code: Awaited<ReturnType<typeof codeJob>>,
  job: Json,
  n: number,
  sha: string,
) {
  forge.pulls.set(n, { sha, merged: false });
  forge.diffs.set(n, `diff --git a/src/a.ts b/src/a.ts\n+const x = 1 // ${sha}\n`);
  forge.files.set(n, [{ filename: 'src/a.ts', status: 'modified', additions: 1, deletions: 0 }]);
  const opened = await tool(slot, 'code_pull_opened', {
    task_id: code.taskId,
    number: n,
    url: `https://github.com/me/${code.name}/pull/${n}`,
    branch: `moida/${code.taskId}`,
    head_sha: sha,
    checks: [],
  });
  assert.equal(opened.ok, true, JSON.stringify(opened.body));
  const asked = await tool(String(job.run_token), 'request_approval', {
    request_id: `merge-${code.taskId}-${sha}`,
    action: 'code.pr.merge',
    target_kind: 'pull_request',
    target_id: opened.body.pull_id,
    target_version: opened.body.version,
    note: 'PR을 열었어요',
  });
  assert.equal(asked.ok, true, JSON.stringify(asked.body));
  await drain();
  return { pullId: String(opened.body.pull_id), approvalId: String(asked.body.approval_id) };
}

/** 열린 검토 일을 러너가 빌린다: 작업 토큰과 review_id */
async function reviewJob(name: string, round: number) {
  const job = await lease(runner, (j) => {
    const t = j.task as Json;
    return (
      t.kind === 'code_review' &&
      String(t.title).includes(`${name} `) &&
      String(t.title).includes(`(${round}회차)`)
    );
  });
  const reviewId = /review_id: ([0-9a-f-]{36})/.exec(JSON.stringify(job))?.[1];
  assert.ok(reviewId, '지시에 review_id가 있다');
  return { token: String(job.run_token), reviewId };
}

const must = { path: 'src/a.ts', line: 1, severity: 'must', body: '빈 목록이면 죽어요' };

before(async () => {
  api = await ApiClient.start();
  owner = await api.signIn();
  // 일을 빌려 주려면 사이트 주소가 있어야 한다
  const space = ok(await api.get('/api/space'));
  ok(
    await api.request('PUT', '/api/space', owner, {
      name: '돌무더기',
      siteUrl: api.baseUrl,
      version: space.version,
    }),
  );
  runner = String(
    ok(
      await api.request('POST', '/api/devices/runner', owner, {
        requestId: randomUUID(),
        name: '검토 러너',
      }),
      201,
    ).token,
  );
  const secret = api.service(ServerRunnerPolicy).codeSecret();
  slot = String(
    ok(await api.request('POST', '/api/devices/code-runner', owner, { secret, slot: '8' })).token,
  );
  ok(
    await api.request('PUT', '/api/ai/claude/token', owner, {
      token: `sk-ant-oat01-${randomUUID()}`,
    }),
  );
  const entry = resolve(process.cwd(), '../../plugins/code-github/server/fake-forge');
  forge = new (require(entry) as { FakeForge: new (t: string) => FakeForge }).FakeForge(TOKEN);
  await forge.start();
  ok(await api.request('POST', '/api/plugins/code-github/enable', owner));
  ok(
    await api.request('PUT', '/api/plugins/code-github/settings', owner, {
      values: { apiUrl: forge.url },
    }),
  );
  // 앞선 파일(code-github-repos)이 같은 DB에 github MCP를 만들었으면 그것을 쓴다
  const made = await api.request('POST', '/api/external-tools/presets/github', owner, {
    requestId: randomUUID(),
  });
  const preset =
    made.status === 409
      ? (ok(await api.get('/api/external-tools', owner)).tools as Json[]).find(
          (t) => t.name === 'github',
        )!
      : ok(made, 201);
  ok(
    await api.request('POST', `/api/external-tools/${preset.id}/secret`, owner, {
      version: preset.version,
      secret: `Bearer ${TOKEN}`,
    }),
  );
  agentId = String(
    ok(
      await api.request('POST', '/api/agents', owner, {
        requestId: randomUUID(),
        name: '코드 담당 (검토 시험)',
        tool: 'claude',
        approvalActions: ['code.pr.merge'],
      }),
      201,
    ).id,
  );
  // 같은 공간의 앞 시험이 역할 에이전트를 멈춰 두었을 수 있다: 코드 검토 에이전트는 켜 둔다
  const { agents } = ok(await api.get('/api/agents', owner)) as { agents: Json[] };
  for (const a of agents.filter((x) => x.preset === 'code-reviewer' && x.status === 'paused'))
    ok(await api.request('POST', `/api/agents/${a.id}/resume`, owner, { version: a.version }));
});
after(async () => {
  await forge.stop();
  await api.close();
});

describe('AI PR 검토 (K3b-2)', () => {
  test('머지 승인이 오르면 검토 일이 열리고, 그 작업 토큰만 code_pr_read로 지시 · PR · diff · 파일을 읽는다', async () => {
    const code = await codeJob();
    await openPull(code, code.job, 501, SHA(501));
    const review = await reviewJob(code.name, 1);
    const spec = await tool(review.token, 'code_pr_read', {
      review_id: review.reviewId,
      method: 'get_spec',
    });
    assert.equal(spec.body.spec, code.instruction);
    const pr = await tool(review.token, 'code_pr_read', {
      review_id: review.reviewId,
      method: 'get',
    });
    assert.equal(pr.body.head_sha, SHA(501));
    const diff = await tool(review.token, 'code_pr_read', {
      review_id: review.reviewId,
      method: 'get_diff',
    });
    assert.match(String(diff.body.diff), /const x = 1/);
    assert.equal(diff.body.truncated, false);
    const files = await tool(review.token, 'code_pr_read', {
      review_id: review.reviewId,
      method: 'get_files',
    });
    assert.deepEqual(
      (files.body.files as Json[]).map((f) => f.path),
      ['src/a.ts'],
    );
    assert.equal(
      JSON.stringify([spec, pr, diff, files]).includes(TOKEN),
      false,
      '토큰은 AI에게 가지 않는다',
    );
    // 다른 일의 작업 토큰은 봉인한 review_id가 아니라 없는 것과 같다
    const other = await tool(String(code.job.run_token), 'code_pr_read', {
      review_id: review.reviewId,
      method: 'get',
    });
    assert.equal(other.ok, false);
  });

  test('관리자는 PR 주소로 바뀐 코드를 본다 (2026-12-07). 이 공간의 PR이 아니면 404, 방문자는 못 본다', async () => {
    const code = await codeJob();
    await openPull(code, code.job, 511, SHA(511));
    const url = `https://github.com/me/${code.name}/pull/511`;
    const seen = ok(await api.get(`${BASE}/diff?url=${encodeURIComponent(url)}`, owner));
    assert.equal((seen.pull as Json).number, 511);
    assert.match(String(seen.diff), /const x = 1/);
    assert.deepEqual(
      (seen.files as Json[]).map((f) => [f.path, f.additions, f.deletions]),
      [['src/a.ts', 1, 0]],
    );
    assert.equal(JSON.stringify(seen).includes(TOKEN), false, '토큰은 싣지 않는다');
    const elsewhere = encodeURIComponent('https://github.com/other/repo/pull/1');
    assert.equal((await api.get(`${BASE}/diff?url=${elsewhere}`, owner)).status, 404);
    assert.notEqual((await api.get(`${BASE}/diff?url=${encodeURIComponent(url)}`)).status, 200);
  });

  test('fix는 must · should가 있어야 받고, 회차 안이면 승인을 돌려보내 같은 코드 일이 다시 한다. 다음 회차 pass는 승인 카드로', async () => {
    const code = await codeJob();
    const first = await openPull(code, code.job, 502, SHA(502));
    const r1 = await reviewJob(code.name, 1);
    const verdict = (token: string, reviewId: string, sha: string, v: string, findings: Json[]) =>
      tool(token, 'code_pr_verdict', {
        review_id: reviewId,
        request_id: randomUUID(),
        head_sha: sha,
        verdict: v,
        summary: v === 'pass' ? '지시대로 고쳤어요' : '빈 목록 처리가 빠졌어요',
        findings,
      });
    const onlyNit = await verdict(r1.token, r1.reviewId, SHA(502), 'fix', [
      { ...must, severity: 'nit' },
    ]);
    assert.equal(onlyNit.ok, false, 'nit만으로는 fix가 아니다');
    const fix = await verdict(r1.token, r1.reviewId, SHA(502), 'fix', [must]);
    assert.equal(fix.body.next, 'redo', JSON.stringify(fix.body));
    await drain();
    const sent = ok(await api.get(`/api/approvals/${first.approvalId}`, owner));
    assert.equal(sent.status, 'revision_requested');
    assert.match(String(sent.note), /\[must\] src\/a\.ts:1 빈 목록이면 죽어요/);
    // 같은 코드 일을 칸이 다시 빌려 같은 PR에 새 커밋을 올린다
    const again = await lease(slot, (j) => (j.task as Json).id === code.taskId);
    await openPull(code, again, 502, SHA(503));
    const r2 = await reviewJob(code.name, 2);
    const pass = await verdict(r2.token, r2.reviewId, SHA(503), 'pass', []);
    assert.equal(pass.body.next, 'approval');
    const pull = ok(await api.get(`${BASE}/pulls/${first.pullId}`, owner));
    const card = pull.review as Json;
    assert.deepEqual(
      [card.round, card.verdict, card.summary, card.postState],
      [2, 'pass', '지시대로 고쳤어요', null],
    );
    // 정한 판정은 다시 불러도 처음 답
    const repeat = await verdict(r2.token, r2.reviewId, SHA(503), 'fix', [must]);
    assert.deepEqual([repeat.body.verdict, repeat.body.next], ['pass', 'approval']);
  });

  test('그사이 head가 바뀌었으면 stale로 닫고 돌려보내지 않는다', async () => {
    const code = await codeJob();
    const opened = await openPull(code, code.job, 504, SHA(504));
    const review = await reviewJob(code.name, 1);
    const moved = await tool(review.token, 'code_pr_verdict', {
      review_id: review.reviewId,
      request_id: randomUUID(),
      head_sha: SHA(999),
      verdict: 'fix',
      summary: '옛 커밋',
      findings: [must],
    });
    assert.deepEqual([moved.body.state, moved.body.next], ['stale', 'stale']);
    assert.equal(ok(await api.get(`/api/approvals/${opened.approvalId}`, owner)).status, 'pending');
  });

  test('켠 저장소만: 서버가 COMMENT 리뷰(줄 댓글 묶음)와 요약 댓글 하나를 올리고, 줄이 diff 밖이면 본문만 올린다', async () => {
    const code = await codeJob(true);
    const opened = await openPull(code, code.job, 505, SHA(505));
    const review = await reviewJob(code.name, 1);
    const done = await tool(review.token, 'code_pr_verdict', {
      review_id: review.reviewId,
      request_id: randomUUID(),
      head_sha: SHA(505),
      verdict: 'pass',
      summary: '좋아요',
      findings: [
        { ...must, severity: 'nit', body: '이름이 짧아요' },
        { path: 'README.md', severity: 'nit', body: '설명 한 줄' },
      ],
    });
    assert.equal(done.body.next, 'approval');
    forge.rejectLines = true;
    await runJob('review-post');
    forge.rejectLines = false;
    const [n, posted] = forge.reviews.at(-1) ?? [0, {}];
    assert.deepEqual([n, posted.event, posted.commit_id], [505, 'COMMENT', SHA(505)]);
    assert.deepEqual(posted.comments, [], '줄을 GitHub가 받지 않으면 본문만');
    assert.match(String(posted.body), /README\.md 설명 한 줄/);
    const summary = [...forge.comments.values()].find(([pr]) => pr === 505);
    assert.match(String(summary?.[1]), /moida-review/);
    const card = ok(await api.get(`${BASE}/pulls/${opened.pullId}`, owner)).review as Json;
    assert.equal(card.postState, 'posted');
    // 끈 저장소의 검토는 옮기지 않는다 (앞 시험들의 PR)
    assert.equal(
      forge.reviews.some(([pr]) => pr === 502 || pr === 501),
      false,
    );
  });
});
