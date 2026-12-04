import { TableRepository } from '../../platform';
import type { PilotCounts } from '../skill/skill-pilot.policy';
import { TaskScore } from '../task/task-score.policy';
import { configTrials } from '../task.schema';
import type { ConfigTrialRow } from '../task.tables';
import { ConfigTrial } from './config-trial';
import { ConfigTrials } from './config-trial.policy';

// task.config_trials ↔ ConfigTrial (docs/운영.md 13.5 P7). 견주기의 근거(골든 일의 토큰 · 시범 일의 성적)는 작업 표에서 센다
export class ConfigTrialRepository extends TableRepository<ConfigTrialRow, ConfigTrial> {
  protected readonly table = configTrials;
  protected readonly noun = '설정 견주기';

  protected toEntity(row: ConfigTrialRow): ConfigTrial {
    return ConfigTrial.restore(row);
  }

  /** 열린 견주기 수와 같은 대상 · 후보의 열린 견주기가 있는지 (공간 advisory 잠금 뒤에 센다) */
  async openOf(
    spaceId: string,
    trial: { kind: string; agentId: string | null; candidate: string },
  ): Promise<{ count: number; same: boolean }> {
    await this
      .sql`SELECT pg_advisory_xact_lock(hashtextextended(${`task.config_trial:${spaceId}`}, 0))`;
    const [row] = await this.sql<{ n: number; same: number }[]>`
      SELECT count(*)::int AS n,
        count(*) FILTER (WHERE kind = ${trial.kind} AND agent_id IS NOT DISTINCT FROM ${trial.agentId}
          AND candidate = ${trial.candidate})::int AS same
      FROM task.config_trials
      WHERE space_id = ${spaceId} AND status IN ('proposed', 'running', 'piloting', 'won')`;
    return { count: Number(row?.n ?? 0), same: Number(row?.same ?? 0) > 0 };
  }

  /** 시범 중인 견주기 (일을 빌려 줄 때) */
  piloting(spaceId: string): Promise<ConfigTrialRow[]> {
    return this.sql<ConfigTrialRow[]>`
      SELECT * FROM task.config_trials WHERE space_id = ${spaceId} AND status = 'piloting'
      ORDER BY created_at`;
  }

  /** 골든 비교로 돌린 일의 토큰 합 (쪽마다, 채점 일은 뺀다) */
  async tokensOf(spaceId: string, trialId: string): Promise<{ new: number; now: number }> {
    const rows = await this.sql<{ arm: string; tokens: number }[]>`
      SELECT substring(t.request_id from ${`:${ConfigTrials.batch(trialId, '')}(new|now):`}) AS arm,
        coalesce(sum(e.tokens), 0)::float8 AS tokens
      FROM task.tasks t JOIN task.task_events e ON e.task_id = t.id
      WHERE t.space_id = ${spaceId} AND t.request_id LIKE ${`golden:%:${ConfigTrials.batch(trialId, '')}%`}
        AND t.request_id NOT LIKE '%:review'
      GROUP BY 1`;
    const of = (arm: string) => Number(rows.find((r) => r.arm === arm)?.tokens ?? 0);
    return { new: of('new'), now: of('now') };
  }

  /**
   * 시범을 연 뒤 끝난 실제 일의 성적 (TaskScore): 시범 몫으로 돈 일(payload.configTrial이 이 견주기의 pilot)과 나머지.
   * 대상은 그 에이전트의 일 (지시문 틀이면 에이전트가 있는 모든 일)
   */
  async pilotCounts(trial: ConfigTrialRow): Promise<{ pilot: PilotCounts; now: PilotCounts }> {
    const since = trial.pilot_started_at ?? trial.created_at;
    const rows = await this.sql<(PilotCounts & { pilot: boolean })[]>`
      SELECT (t.payload->${ConfigTrials.MARK}->>'id' = ${trial.id}) IS TRUE AS pilot,
        count(*) FILTER (WHERE t.status = 'done')::int AS done,
        count(*) FILTER (WHERE t.status = 'failed')::int AS failed,
        count(*) FILTER (WHERE t.status = 'done' AND ${TaskScore.sentBack(this.sql, 't.id')} = 0)::int AS first_pass
      FROM task.tasks t
      WHERE t.space_id = ${trial.space_id} AND t.status IN ('done', 'failed') AND t.finished_at >= ${since}
        AND t.agent_id IS NOT NULL AND ${TaskScore.real(this.sql, 't')}
        AND (${trial.agent_id}::uuid IS NULL OR t.agent_id = ${trial.agent_id}::uuid)
      GROUP BY 1`;
    const pick = (pilot: boolean): PilotCounts => {
      const r = rows.find((x) => x.pilot === pilot);
      return { done: r?.done ?? 0, failed: r?.failed ?? 0, first_pass: r?.first_pass ?? 0 };
    };
    return { pilot: pick(true), now: pick(false) };
  }
}
