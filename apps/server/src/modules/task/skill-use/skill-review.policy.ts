import type { SkillCandidate, SkillRoleScoreRow } from '../skill/skill.view';
import type { JobSkillChoice } from '../task/job.view';
import type { TaskRow } from '../task.tables';
import { SkillChoices } from './skill-choice.policy';

/** 점검에 싣는 관리자의 수정 요청 메모 한 줄 */
export interface SkillReviewNote {
  note: string;
  task_title: string | null;
  decided_at: Date | null;
}

// 역할의 성장 점검 (2026-11-28 역할마다 스킬을 키운다, 주간 점검 Moida 2 S4c): 역할 에이전트가 끝낸 일이 지난 점검 뒤로 EVERY_DONE개 쌓이거나
// 한 주가 지나 WEEK_MIN_DONE개가 쌓이면 그 역할 에이전트에게
// "스킬 점검" 일 하나를 맡긴다 (Lessons와 같은 모양: 공간 · 역할 · 날마다 하나, 낮은 우선순위). 점검은 그 역할 스킬들의 점수와
// 최근 수정 요청 메모를 보고 새 스킬 · 새 버전 · 안 쓰는 스킬 내리기를 propose_skill로 제안한다 (받아들이는 것은 관리자). 상태 없음
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. SkillReviewHandler가 쓴다
export class SkillReviews {
  /** 점검을 여는 끝낸 일의 수 */
  static readonly EVERY_DONE = 10;
  static readonly PREFIX = 'skill-review:';
  /** 대화의 일(10) · 보통 일(0) · 배우기(-5)보다 뒤 */
  static readonly PRIORITY = -6;
  static readonly NOTES_MAX = 10;
  private static readonly NOTE_TEXT = 400;
  private static readonly OPEN: readonly string[] = ['queued', 'running', 'waiting'];

  /** 주간 점검 (docs/운영.md 5.2의 8): 지난 점검이 이만큼 지났고 그 뒤로 끝낸 일이 WEEK_MIN_DONE개 이상이면 연다 */
  static readonly WEEK_MS = 7 * 24 * 60 * 60 * 1000;
  static readonly WEEK_MIN_DONE = 3;

  /**
   * 시작할 때인가: 열린 점검이 없고, 그 뒤로 끝낸 일이 EVERY_DONE개 이상이거나
   * 지난 점검에서 한 주가 지났고 WEEK_MIN_DONE개 이상 (첫 점검은 EVERY_DONE개부터)
   */
  static due(
    last: Pick<TaskRow, 'status' | 'created_at'> | null,
    done: number,
    now: Date = new Date(),
  ): boolean {
    if (last !== null && SkillReviews.OPEN.includes(last.status)) return false;
    if (done >= SkillReviews.EVERY_DONE) return true;
    return (
      last !== null &&
      now.getTime() - last.created_at.getTime() >= SkillReviews.WEEK_MS &&
      done >= SkillReviews.WEEK_MIN_DONE
    );
  }

  /** 공간 · 역할 · 날(UTC)마다 일 하나 */
  static requestId(spaceId: string, role: string, now: Date): string {
    return `${SkillReviews.PREFIX}${spaceId}:${role}:${now.toISOString().slice(0, 10)}`;
  }

  /** 지난 점검을 찾는 request_id 앞부분 */
  static prefixOf(spaceId: string, role: string): string {
    return `${SkillReviews.PREFIX}${spaceId}:${role}:`;
  }

  static title(roleName: string): string {
    return `스킬 점검: ${roleName}`;
  }

  /** 지시문 틀 skill-review의 자리 */
  static fields(
    roleName: string,
    role: string,
    done: number,
    candidates: readonly SkillCandidate[],
    rows: readonly SkillRoleScoreRow[],
    notes: readonly SkillReviewNote[],
  ): Record<string, string | number> {
    const choices = SkillChoices.pick(candidates, role, rows, []);
    const mine = choices.filter((c) => c.mine);
    const others = choices.filter((c) => !c.mine).map((c) => c.name);
    return {
      role: roleName,
      key: role,
      done,
      skills: mine.length > 0 ? mine.map((c) => SkillReviews.line(c)).join('\n') : '- (없음)',
      others: others.join(', ') || '(없음)',
      notes: notes.length > 0 ? notes.map((n) => SkillReviews.noteLine(n)).join('\n') : '- (없음)',
    };
  }

  private static line(c: JobSkillChoice): string {
    const score = c.score === null ? `판단 보류 · ${c.tasks}건` : `통과 ${c.score}% · ${c.tasks}건`;
    return `- ${c.name} (${score}) — ${c.description}`;
  }

  private static noteLine(n: SkillReviewNote): string {
    const day = n.decided_at ? n.decided_at.toISOString().slice(0, 10) : '-';
    const text = n.note.replace(/\s+/g, ' ').trim().slice(0, SkillReviews.NOTE_TEXT);
    return `- [${day}] ${n.task_title ?? '일'}: ${text}`;
  }
}
