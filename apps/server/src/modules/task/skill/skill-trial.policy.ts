import { type GoldenRunRow, GoldenRuns } from '../golden/golden.policy';

// 시범 전 골든 비교 (Moda 2 S4c, docs/운영.md 5.2의 5). 상태 없음.
// 검토 에이전트의 시험(SkillCheck)을 지난 있는 스킬의 새 판은 바로 일의 20%에 나눠 쓰지 않고, 먼저 그 스킬을 키우는 역할의
// 고른 골든 과제를 새 판(new) · 지금 판(now)으로 K번씩 돌려 pass^k를 견준다. 새 판이 지금 판 이상이면 나눠 쓰기(share)로,
// 아니면 되돌린다. 견줄 골든 과제가 없으면 바로 나눠 쓰기로 간다.
// 골든 일은 묶음 이름으로 알아본다 (request_id golden:<과제>:trial-<제안>-<new|now>:<k>), 새 판 쪽 일은 payload.skillTrial로
// 시범 판을 받는다 (SkillRepository.current)
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 규칙 한 곳. 시범 · 골든 · 스킬 판 고르기가 쓴다
export class SkillTrial {
  static readonly NEW = 'new';
  static readonly NOW = 'now';
  /** 한 번 견주는 골든 과제 수 (과제마다 K번 × 두 판) */
  static readonly GOLDENS_MAX = 5;
  private static readonly PREFIX = 'trial-';
  private static readonly BATCH = /^trial-([0-9a-f-]{36})-(new|now)$/;

  /** 견주는 묶음의 이름 */
  static batch(draftId: string, arm: string): string {
    return `${SkillTrial.PREFIX}${draftId}-${arm}`;
  }

  /** 묶음 이름 → 제안 id · 판. 견주는 묶음이 아니면 null */
  static parse(batch: string): { draftId: string; arm: string } | null {
    const found = SkillTrial.BATCH.exec(batch);
    return found ? { draftId: found[1] ?? '', arm: found[2] ?? '' } : null;
  }

  /** 골든 일의 request_id(golden:<과제>:<묶음>:<k>[:review])에서 묶음 */
  static batchOf(requestId: string): string {
    return requestId.split(':')[2] ?? '';
  }

  /**
   * 견주기의 판정: 두 판의 일이 모두 정해졌으면(채점이 끝났거나 일이 실패 · 취소) 판마다 pass^k(과제마다 K번 모두 통과한 몫)를
   * 견줘 share(새 판 ≥ 지금 판) · drop, 아직이면 wait. 실패 · 취소한 일은 떨어진 것으로 센다
   */
  static decide(rows: readonly GoldenRunRow[]): 'share' | 'drop' | 'wait' {
    const rates = SkillTrial.rates(rows, (batch) => SkillTrial.parse(batch)?.arm ?? null);
    if (rates === null) return 'wait';
    return rates.fresh >= rates.now ? 'share' : 'drop';
  }

  /**
   * 두 판(new · now)의 pass^k (0~1). armOf는 묶음 이름 → 판 (스킬 견주기 · 설정 견주기 ConfigTrials가 함께 쓴다).
   * 정해지지 않은 일이 있거나 한 판이라도 일이 없으면 null
   */
  static rates(
    rows: readonly GoldenRunRow[],
    armOf: (batch: string) => string | null,
  ): { fresh: number; now: number } | null {
    const arms = new Map<string, Map<string, { runs: number; passed: number }>>();
    for (const row of rows) {
      const arm = armOf(SkillTrial.batchOf(row.request_id));
      const golden = row.request_id.split(':')[1] ?? '';
      if (!arm) continue;
      if (!SkillTrial.settled(row)) return null;
      const byGolden = arms.get(arm) ?? new Map();
      const g = byGolden.get(golden) ?? { runs: 0, passed: 0 };
      g.runs += 1;
      if (row.review_status === 'done' && GoldenRuns.passed(row.review_result)) g.passed += 1;
      byGolden.set(golden, g);
      arms.set(arm, byGolden);
    }
    const rate = (arm: string) => {
      const all = [...(arms.get(arm)?.values() ?? [])];
      return all.length === 0 ? null : all.filter((g) => g.passed === g.runs).length / all.length;
    };
    const fresh = rate(SkillTrial.NEW);
    const now = rate(SkillTrial.NOW);
    return fresh === null || now === null ? null : { fresh, now };
  }

  /** 돌린 일 하나가 정해졌는가: 채점이 끝났거나, 일 · 채점이 실패 · 취소 */
  private static settled(row: GoldenRunRow): boolean {
    const over = ['failed', 'cancelled'];
    if (over.includes(row.status)) return true;
    return row.review_status === 'done' || over.includes(row.review_status ?? '');
  }
}
