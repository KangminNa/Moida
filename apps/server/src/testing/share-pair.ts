import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { ApiClient, type ApiResult, type TestUser } from './api-client';
import { TestHub } from './hub-app';

// 남의 컴퓨터를 허락받아 쓰는 시험의 준비 (O5b, docs/팀.md 7장): 관리자와 민지가 저마다 컴퓨터를 켜 두었고,
// 민지는 자기 Moda에게 /work의 파일 · 셸과 화면 보기를 줬다. 관리자의 Moda가 자기 컴퓨터에서 일을 하나 빌렸다 (moda)

// biome-ignore lint/suspicious/noExplicitAny: 응답 JSON을 읽는 테스트 (모양은 assert가 본다)
type Json = Record<string, any>;

export interface Computer {
  readonly id: string;
  readonly token: string;
  readonly link: TestHub;
}

function ok(res: ApiResult, status = 200): Json {
  assert.equal(res.status, status, res.text);
  return res.json();
}

/** MCP 도구 하나. 오류면 { error } */
export async function call(api: ApiClient, token: string, name: string, args: Json): Promise<Json> {
  const res = await api.mcp(token, 'tools/call', { name, arguments: args });
  const { result } = res.json() as Json;
  assert.ok(result, res.text);
  if (result.isError) return { error: JSON.parse(result.content[0]?.text ?? '{}') };
  return result.structuredContent;
}

/** 회차가 작업 폴더에 남긴 커밋: 시작할 때와 AI가 끝났을 때 */
export interface Work {
  readonly from: string;
  readonly to: string;
}

/** 그 컴퓨터의 러너가 일 하나를 끝낸다. work가 null이면 커밋을 알리지 않는 옛 앱의 러너 */
export async function finishJob(
  api: ApiClient,
  token: string,
  job: Json,
  work: Work | null,
  result: Json = { text: '고쳤어요' },
): Promise<void> {
  const run = { task_id: job.task.id, run_id: job.run_id };
  if (work) {
    const at = await call(api, token, 'report_progress', {
      ...run,
      events: [],
      work_from: work.from,
    });
    assert.ok(!at.error, JSON.stringify(at));
  }
  const got = await call(api, token, 'submit_result', {
    ...run,
    request_id: randomUUID(),
    status: 'done',
    result,
    ...(work ? { work_to: work.to } : {}),
  });
  assert.ok(!got.error, JSON.stringify(got));
}

/** 그 사람의 컴퓨터 하나를 켠다 */
export async function computer(
  api: ApiClient,
  who: TestUser,
  name: string,
  hello: Json = {},
): Promise<Computer> {
  const token = await TestHub.device(api, who, name);
  const link = await TestHub.ready(api, token, { name, shares: true, ...hello });
  const list = ok(await api.get('/api/hubs', who)).hubs as Json[];
  return { id: String(list.find((h) => h.name === name)?.id), token, link };
}

/** 그 앱에 온 grants 가운데 조건에 맞는 첫 번째 */
export async function grantsUntil(link: TestHub, fits: (data: Json) => boolean): Promise<Json> {
  for (let i = 0; i < 20; i++) {
    const { data } = await link.next('grants');
    if (fits(data)) return data;
  }
  throw new Error('기다린 grants가 오지 않았다');
}

export async function sharePair() {
  const api = await ApiClient.start();
  const owner = await api.signIn();
  await api.useSiteUrl(owner);
  const { user: member, id: memberId } = await api.joinMember(owner, '민지');
  const mine = await computer(api, owner, `관리자 PC ${randomUUID().slice(0, 4)}`);
  const theirs = await computer(api, member, `민지 PC ${randomUUID().slice(0, 4)}`);
  for (const [hand, target, mode] of [
    ['files', '/work', 'write'],
    ['shell', '/work', 'write'],
    ['desktop', '', 'read'],
  ])
    ok(
      await api.request('POST', `/api/hubs/${theirs.id}/grants`, member, { hand, target, mode }),
      201,
    );
  const chat = ok(
    await api.request('POST', '/api/chats', owner, {
      requestId: randomUUID(),
      message: '민지 PC의 정산 파일을 봐 줘',
      target: mine.id,
    }),
    201,
  );
  const chatId = String(chat.id);
  const got = await call(api, mine.token, 'next_jobs', {
    tools: ['claude'],
    own_logins: ['claude'],
    wait_seconds: 0,
    limit: 10,
  });
  const job = (got.jobs as Json[]).find((j) => j.task.payload?.chat?.chatId === chatId);
  assert.ok(job, JSON.stringify(got));
  const moda = String(job.run_token);
  const close = () => {
    mine.link.close();
    theirs.link.close();
    return api.close();
  };
  const taskId = String(job.task.id);
  return { api, owner, member, memberId, mine, theirs, chatId, taskId, moda, close };
}
