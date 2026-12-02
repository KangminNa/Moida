import type { Database } from '../modules/platform';

/**
 * 검토 루프(Moda 2 S4a, ReviewLoop)의 검토 에이전트를 멈춘다. 카드의 모양 · 결재 흐름만 보는 시험이 검토 · Moda 판단
 * 일을 돌리지 않게: 대표에게 검토자 짝이 없으면 2단계를 할 수 없어 카드는 "통과하지 못함"으로 바로 실린다.
 * 검토 루프 자체는 review-loop.api.test.ts가 본다. 돌려준 함수로 앞의 상태로 돌린다 (뒤 파일이 순서에 기대지 않게)
 */
export async function pauseGateReviewer(db: Database): Promise<() => Promise<void>> {
  const [row] =
    await db.sql`SELECT status FROM task.agents WHERE preset = 'reviewer' AND deleted_at IS NULL`;
  const was = String(row?.status ?? 'active');
  await db.sql`UPDATE task.agents SET status = 'paused' WHERE preset = 'reviewer' AND deleted_at IS NULL`;
  return async () => {
    await db.sql`UPDATE task.agents SET status = ${was} WHERE preset = 'reviewer' AND deleted_at IS NULL`;
  };
}
