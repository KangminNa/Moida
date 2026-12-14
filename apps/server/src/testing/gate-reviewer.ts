import { randomUUID } from 'node:crypto';
import { Database } from '../modules/platform';
import type { ApiClient, TestUser } from './api-client';

/**
 * 검토 루프(Moda 2 S4a, ReviewLoop)의 2단계(검토)를 끈다. 카드의 모양 · 결재 흐름만 보는 시험이 검토 · Moda 판단
 * 일을 돌리지 않게: 대표의 검토자 짝이 멈춰 있으면 2단계를 할 수 없어 카드는 "통과하지 못함"으로 바로 실린다.
 * 에이전트는 Moda 하나라(2026-12-14) 짝이 없으면 Moda 자신이 검토한다: 그래서 멈춘 짝 하나를 만들어 대표에 묶는다.
 * 검토 루프 자체는 review-loop.api.test.ts가 본다. 돌려준 함수로 짝을 풀어 앞의 상태로 돌린다 (뒤 파일이 순서에 기대지 않게).
 * 대표가 없으면 대화 하나로 만들고 그 회차는 거둔다
 */
export async function pauseGateReviewer(
  api: ApiClient,
  owner: TestUser,
): Promise<() => Promise<void>> {
  const db = api.service(Database);
  let lead = (await api.get('/api/agents/lead', owner)).json().lead;
  if (!lead) {
    const res = await api.request('POST', '/api/chats', owner, {
      requestId: randomUUID(),
      message: '대표를 만드는 첫 대화',
    });
    if (res.status !== 201) throw new Error(`대표를 만들지 못했어요: ${res.text}`);
    await db.sql`
      UPDATE task.tasks SET status = 'cancelled', lease_until = NULL, wait_reason = NULL, wait_until = NULL
      WHERE request_id LIKE ${`chat:${String(res.json().id)}:%`} AND status IN ('queued', 'running', 'waiting')`;
    lead = (await api.get('/api/agents/lead', owner)).json().lead;
  }
  // 짝은 대표와 다른 AI 도구여야 한다 (관리자의 짝짓기 규칙, 시험이 API로 다시 묶을 수 있게)
  const leadTool = String((lead as { tool: string }).tool);
  const made = await api.request('POST', '/api/agents', owner, {
    requestId: randomUUID(),
    name: `멈춘 검토 ${randomUUID().slice(0, 8)}`,
    tool: leadTool === 'codex' ? 'claude' : 'codex',
  });
  if (made.status !== 201) throw new Error(`검토 짝을 만들지 못했어요: ${made.text}`);
  const pairId = String(made.json().id);
  const leadId = String((lead as { id: string }).id);
  const [row] = await db.sql`SELECT reviewer_id FROM task.agents WHERE id = ${leadId}`;
  const was = (row?.reviewer_id as string | null) ?? null;
  await db.sql`UPDATE task.agents SET status = 'paused' WHERE id = ${pairId}`;
  await db.sql`UPDATE task.agents SET reviewer_id = ${pairId} WHERE id = ${leadId}`;
  return async () => {
    await db.sql`UPDATE task.agents SET reviewer_id = ${was} WHERE id = ${leadId}`;
  };
}
