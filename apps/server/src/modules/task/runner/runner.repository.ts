import { TableRepository } from '../../platform';
import { runners } from '../task.schema';
import type { RunnerRow } from '../task.tables';
import { Runner } from './runner';

// task.runners ↔ Runner. 켜기·끄기는 기반의 저장으로, 마지막으로 닿은 때는 version 없이 바로 적는다 (진행 보고의 saveLease처럼).
export class RunnerRepository extends TableRepository<RunnerRow, Runner> {
  protected readonly table = runners;
  protected readonly noun = '러너';

  protected toEntity(row: RunnerRow): Runner {
    return Runner.restore(row);
  }

  /**
   * 러너가 서버에 닿았다 (next_jobs · report_progress · ai_login · ai_signin). 처음이면 일을 받는 상태로 줄을 만든다.
   * 칸인지(sandbox)는 러너가 알리는 값이 아니라 기기의 권한이라 늘 덮어쓴다. 줄을 돌려준다 (일 받기 · 묶기에 쓴다).
   * 서버 브라우저에 붙었는지(browser, O-1)는 next_jobs만 알린다: 다른 길은 null로 그대로 둔다.
   * 어느 컴퓨터의 Moida 앱인지(hubId, M2)도 next_jobs만 알린다 (허브 기기 토큰이면 그 허브).
   * version은 올리지 않는다
   */
  async seen(
    spaceId: string,
    deviceId: string,
    now: Date,
    sandbox: boolean,
    browser: boolean | null = null,
    hubId: string | null = null,
  ): Promise<RunnerRow> {
    const [row] = await this.sql<RunnerRow[]>`
      INSERT INTO task.runners (space_id, device_id, last_seen_at, sandbox, browser, hub_id)
      VALUES (${spaceId}, ${deviceId}, ${now}, ${sandbox}, ${browser ?? false}, ${hubId})
      ON CONFLICT (device_id) DO UPDATE
        SET last_seen_at = EXCLUDED.last_seen_at, sandbox = EXCLUDED.sandbox,
          browser = coalesce(${browser}::boolean, task.runners.browser),
          hub_id = coalesce(${hubId}::uuid, task.runners.hub_id)
      RETURNING *`;
    if (!row) throw new Error('러너 줄을 남기지 못했어요');
    return row;
  }

  /** 이번에 빌릴 때 이 러너가 돌릴 수 있는 엔진 (LeasePolicy.workTools). 바뀔 때만 적고 version은 올리지 않는다 */
  async noteEngines(deviceId: string, engines: readonly string[]): Promise<void> {
    await this.sql`
      UPDATE task.runners SET engines = ${[...engines]}::text[]
      WHERE device_id = ${deviceId} AND engines <> ${[...engines]}::text[]`;
  }

  /** 최근(since 뒤)에 닿았고 일을 받는 서버의 러너들이 돌릴 수 있는 엔진 (대표의 엔진 고르기 · 다른 엔진으로 검토). Moida 앱 러너는 그 컴퓨터의 일만 받아 빼고 센다. hubId를 주면 그 컴퓨터의 앱 러너만 (O4b) */
  async liveEngines(
    spaceId: string,
    since: Date,
    hubId: string | null = null,
  ): Promise<readonly string[]> {
    const rows = await this.sql<{ engine: string }[]>`
      SELECT DISTINCT unnest(engines) AS engine FROM task.runners
      WHERE space_id = ${spaceId} AND accepting AND last_seen_at > ${since} AND hub_id IS NOT DISTINCT FROM ${hubId}::uuid`;
    return rows.map((r) => r.engine).sort();
  }
}
