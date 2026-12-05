import type { Database } from '../modules/platform';

/**
 * 역할 에이전트 하나를 켠다. task 시험 파일들이 끝날 때 대표 말고 모든 에이전트를 멈춰 두므로,
 * 다른 모듈의 시험이 그 역할의 일을 빌려야 하면 이것으로 켠다 (모듈 밖 표의 SQL은 testing에만 둔다)
 */
export async function activateAgent(db: Database, preset: string): Promise<void> {
  await db.sql`UPDATE task.agents SET status = 'active' WHERE preset = ${preset} AND deleted_at IS NULL`;
}
