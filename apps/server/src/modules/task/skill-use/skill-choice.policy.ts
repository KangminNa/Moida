import type { SkillCandidate, SkillRoleScoreRow, SkillScoreLine } from '../skill/skill.view';
import type { JobSkillChoice } from '../task/job.view';
import { TaskScore } from '../task/task-score.policy';

type Counts = Pick<SkillRoleScoreRow, 'tasks' | 'done' | 'failed' | 'first_pass'>;

// 역할마다 스킬을 키운다 (2026-11-28, 사용자 "결국 디자인은 디자인을 위한 스킬을 계속 찾거나 만들어서 활용할 수 있게 각자 성장하는"):
// 에이전트의 지시문에 자기 역할의 스킬을 점수순으로 먼저, 다른 역할 것은 이름만 뒤에 싣는다. 점수는 재기 하나(TaskScore)의
// 기준이다: 최근 기간에 그 스킬로 한 일 가운데 관리자의 수정 요청 · 반려 없이 끝낸 몫, 끝난 일이 적으면 판단 보류. 상태 없음
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. SkillUseQuery · 스킬 점검이 쓴다
export class SkillChoices {
  /** 자기 역할의 스킬 수 */
  static readonly MINE_MAX = 10;
  /** 역할 하나가 가질 수 있는 스킬 수 (D19, docs/운영.md 5.2: 넘으면 새 스킬 대신 합치기 · 내리기) */
  static readonly ROLE_MAX = 10;
  /** 다른 역할의 스킬 수 (이름만) */
  static readonly OTHERS_MAX = 12;
  static readonly DESCRIPTION_MAX = 200;

  /** 이미 ROLE_MAX개를 가진 역할 (내리지 않은 스킬, 역할을 정하지 않은 스킬은 세지 않는다) */
  static fullRoles(candidates: readonly SkillCandidate[], roles: readonly string[]): string[] {
    return roles.filter(
      (role) =>
        candidates.filter((c) => !c.retired && c.roles.includes(role)).length >=
        SkillChoices.ROLE_MAX,
    );
  }

  /** 끝난 일 가운데 한 번에 통과한 몫 (%). 끝난 일이 적으면 null */
  static rate(s: Counts): number | null {
    return TaskScore.rate(s);
  }

  /** 수와 판정 한 줄 */
  static line(c: Counts): SkillScoreLine {
    return { ...c, score: SkillChoices.rate(c) };
  }

  /** 버전을 합친 스킬마다의 수 */
  static totals(rows: readonly SkillRoleScoreRow[]): Map<string, Counts> {
    const totals = new Map<string, Counts>();
    for (const r of rows) {
      const t = totals.get(r.skill) ?? { tasks: 0, done: 0, failed: 0, first_pass: 0 };
      totals.set(r.skill, {
        tasks: t.tasks + r.tasks,
        done: t.done + r.done,
        failed: t.failed + r.failed,
        first_pass: t.first_pass + r.first_pass,
      });
    }
    return totals;
  }

  /** 그 역할을 키우는 스킬인가: moida-roles가 비었거나 그 역할이 있다. 역할 에이전트가 아니면(null) 모두 */
  static grows(candidate: Pick<SkillCandidate, 'roles'>, role: string | null): boolean {
    return role === null || candidate.roles.length === 0 || candidate.roles.includes(role);
  }

  /**
   * 에이전트에게 실을 목록. rows는 그 역할의 점수. skip(일 종류의 기본 스킬 · 지시문 틀)과 내린 스킬은 뺀다.
   * 자기 역할 것은 점수순(판단 보류는 뒤에, 쓴 일 많은 순 · 이름순), 다른 역할 것은 이름순
   */
  static pick(
    candidates: readonly SkillCandidate[],
    role: string | null,
    rows: readonly SkillRoleScoreRow[],
    skip: readonly string[],
  ): JobSkillChoice[] {
    const totals = SkillChoices.totals(rows);
    const live = candidates.filter((c) => !c.retired && !skip.includes(c.name));
    const choice = (c: SkillCandidate, mine: boolean): JobSkillChoice => {
      const t = totals.get(c.name);
      return {
        name: c.name,
        description: c.description.slice(0, SkillChoices.DESCRIPTION_MAX),
        mine,
        score: t ? SkillChoices.rate(t) : null,
        tasks: t?.tasks ?? 0,
      };
    };
    const mine = live
      .filter((c) => SkillChoices.grows(c, role))
      .map((c) => choice(c, true))
      .sort(SkillChoices.order)
      .slice(0, SkillChoices.MINE_MAX);
    const others = live
      .filter((c) => !SkillChoices.grows(c, role))
      .map((c) => choice(c, false))
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, SkillChoices.OTHERS_MAX);
    return [...mine, ...others];
  }

  private static order(a: JobSkillChoice, b: JobSkillChoice): number {
    if ((a.score === null) !== (b.score === null)) return a.score === null ? 1 : -1;
    if (a.score !== null && b.score !== null && a.score !== b.score) return b.score - a.score;
    return b.tasks - a.tasks || a.name.localeCompare(b.name);
  }
}
