import { TaskScore } from '../task/task-score.policy';

/** 시범 판정에 쓰는 한 판의 수 (SkillUseQuery의 점수 한 줄과 같은 칸) */
export type PilotCounts = { done: number; failed: number; first_pass: number };

/** 제안이 내 승인을 받아야 하는가를 보는 칸 */
export type PilotDraftFacts = {
  writes: boolean;
  warnings: readonly string[];
  sourceUrl: string | null;
  /** 지금 판을 관리자가 썼는가 (에이전트의 제안이 아닌 콘솔 판) */
  ownerWrote: boolean;
};

// 스킬 바뀜의 시범 (Moda 2 S4c, docs/운영.md 5.2 · 5.3 · D16 · D17). 상태 없음.
// 에이전트의 제안이 그 일이 끝난 뒤 서버 검사(SkillRisks)를 지나고 내 승인이 필요한 경우가 아니면 새 판이 시범이 된다:
// 일의 SHARE%만(작업 id로 고른다, 같은 일은 늘 같은 판) 새 판으로 돌고, 시범 판 · 지금 판의 끝난 일이 MIN_FINISHED개씩 모이면
// 한 번에 통과한 몫(TaskScore.rate)을 견줘 같거나 나으면 반영, 나쁘면 되돌린다. DAYS_MAX일이 지나도 모이지 않으면 거둔다.
// 내 승인이 필요한 것 (5.3): 위험 문구 경고 · 내리기 · 바깥 출처에서 가져온 것 · 내가 쓴 판을 바꾸는 것 — 지금처럼 스킬 메뉴에서 받아들인다
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. 스킬 판 고르기 · 시범 서비스가 쓴다
export class SkillPilot {
  /** 시범 판으로 도는 일의 몫 (%, D17) */
  static readonly SHARE = 20;
  static readonly MIN_FINISHED = TaskScore.MIN_FINISHED;
  static readonly DAYS_MAX = 14;
  private static readonly DAY_MS = 86_400_000;

  /** 이 일이 시범 몫인가: 작업 id(UUIDv7) 끝 네 자리로 고른다 (같은 일은 다시 빌려도 같은 판) */
  static inPilot(taskId: string): boolean {
    const tail = Number.parseInt(taskId.replace(/-/g, '').slice(-4), 16);
    return Number.isFinite(tail) && tail % 100 < SkillPilot.SHARE;
  }

  /** 내 승인이 필요한 까닭 (5.3). 없으면 null (시범으로 간다) */
  static ownerNeeded(d: PilotDraftFacts): string | null {
    if (!d.writes) return '스킬 내리기';
    if (d.warnings.length > 0) return `위험 문구 경고: ${d.warnings.join(' · ')}`;
    if (d.sourceUrl) return '바깥 출처에서 가져온 스킬';
    if (d.ownerWrote) return '관리자가 쓴 판을 바꾸는 제안';
    return null;
  }

  /** 시범의 판정: 반영 · 되돌림 · 거둠(일이 모이지 않음) · 기다림 */
  static decide(
    pilot: PilotCounts,
    active: PilotCounts,
    startedAt: Date,
    now: Date,
  ): 'promote' | 'drop' | 'expire' | 'wait' {
    const pilotRate = TaskScore.rate(pilot);
    const activeRate = TaskScore.rate(active);
    if (pilotRate !== null && activeRate !== null)
      return pilotRate >= activeRate ? 'promote' : 'drop';
    if (now.getTime() - startedAt.getTime() > SkillPilot.DAYS_MAX * SkillPilot.DAY_MS)
      return 'expire';
    return 'wait';
  }

  /** 여러 줄(역할마다)의 수를 합친다 */
  static sum(rows: readonly PilotCounts[]): PilotCounts {
    return rows.reduce(
      (a, r) => ({
        done: a.done + r.done,
        failed: a.failed + r.failed,
        first_pass: a.first_pass + r.first_pass,
      }),
      { done: 0, failed: 0, first_pass: 0 },
    );
  }
}
