import { randomUUID } from 'node:crypto';
import { Database } from '../modules/platform';
import type { ApiClient, TestUser } from './api-client';

/**
 * 검토 루프(Moda 2 S4a, ReviewLoop)의 검토 에이전트를 멈춘다. 카드의 모양 · 결재 흐름만 보는 시험이 검토 · Moda 판단
 * 일을 돌리지 않게: 대표에게 검토자 짝이 없으면 2단계를 할 수 없어 카드는 "통과하지 못함"으로 바로 실린다.
 * 검토 루프 자체는 review-loop.api.test.ts가 본다. 돌려준 함수로 앞의 상태로 돌린다 (뒤 파일이 순서에 기대지 않게).
 * 검토 에이전트는 대표와 함께 생긴다 (첫 대화, AgentRoster). 빈 DB에서는 아직 없어 멈출 것이 없고 뒤에 생긴 검토
 * 에이전트가 그대로 돌았다 (이 파일만 돌릴 때만 깨지던 까닭): 대표가 없으면 대화 하나로 만들고 그 회차는 거둔다
 */
export async function pauseGateReviewer(
  api: ApiClient,
  owner: TestUser,
): Promise<() => Promise<void>> {
  const db = api.service(Database);
  const lead = (await api.get('/api/agents/lead', owner)).json().lead;
  if (!lead) {
    const res = await api.request('POST', '/api/chats', owner, {
      requestId: randomUUID(),
      message: '대표를 만드는 첫 대화',
    });
    if (res.status !== 201) throw new Error(`대표를 만들지 못했어요: ${res.text}`);
    await db.sql`
      UPDATE task.tasks SET status = 'cancelled', lease_until = NULL, wait_reason = NULL, wait_until = NULL
      WHERE request_id LIKE ${`chat:${String(res.json().id)}:%`} AND status IN ('queued', 'running', 'waiting')`;
  }
  const [row] =
    await db.sql`SELECT status FROM task.agents WHERE preset = 'reviewer' AND deleted_at IS NULL`;
  if (!row) throw new Error('검토 에이전트가 없어요 (AgentRoster)');
  const was = String(row.status);
  await db.sql`UPDATE task.agents SET status = 'paused' WHERE preset = 'reviewer' AND deleted_at IS NULL`;
  return async () => {
    await db.sql`UPDATE task.agents SET status = ${was} WHERE preset = 'reviewer' AND deleted_at IS NULL`;
  };
}
