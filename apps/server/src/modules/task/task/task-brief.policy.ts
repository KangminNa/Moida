import { type RequestFields, RuleViolation } from '../../platform';

/** 하위 작업의 지시서 (payload.brief): 비운 칸은 없다 */
export type TaskBriefPayload = {
  goal?: string;
  doneWhen?: string[];
  mustNot?: string[];
  tools?: string[];
  freshDays?: number;
};

// 지시서 (Moda 2 S4a, docs/운영.md 4장 "목표 · 완료 조건 · 받을 것 형식 · 쓸 도구 · 하지 말 것"): delegate_task의 하위 작업마다
// 선택 칸 goal · done_when · must_not · tools · fresh_days를 받아 payload.brief로 둔다 (받을 것은 지금처럼 deliver). 상태 없음.
// 러너가 틀 brief로 그리고, 검증 일(SubtaskVerify)은 done_when을 그대로 기준으로, 출처 검사(ClaimCheck)는 fresh_days를 기간으로 쓴다.
// 칸은 모두 선택이다: 작은 일까지 칸을 채우느라 느려지지 않게 (대표 지시문이 큰 일에서 채우라고 한다)
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 읽기 한 곳. SubtaskOrder · SubtaskVerify가 쓴다
export class TaskBrief {
  static readonly GOAL_MAX = 300;
  static readonly DONE_MAX = 6;
  static readonly MUST_NOT_MAX = 5;
  static readonly TOOLS_MAX = 8;
  static readonly LINE_MAX = 200;
  static readonly TOOL_MAX = 60;
  static readonly FRESH_MAX = 3650;

  /** delegate_task 하위 작업의 칸에서. 아무 칸도 없으면 null */
  static read(f: RequestFields): TaskBriefPayload | null {
    const goal = f.optionalText('goal', TaskBrief.GOAL_MAX)?.trim();
    const doneWhen = TaskBrief.lines(
      f.optionalTextList('done_when', TaskBrief.DONE_MAX, TaskBrief.LINE_MAX),
    );
    const mustNot = TaskBrief.lines(
      f.optionalTextList('must_not', TaskBrief.MUST_NOT_MAX, TaskBrief.LINE_MAX),
    );
    const tools = TaskBrief.lines(
      f.optionalTextList('tools', TaskBrief.TOOLS_MAX, TaskBrief.TOOL_MAX),
    );
    const freshDays = f.optionalInteger('fresh_days', 1, TaskBrief.FRESH_MAX);
    const brief: TaskBriefPayload = {
      ...(goal ? { goal } : {}),
      ...(doneWhen.length > 0 ? { doneWhen } : {}),
      ...(mustNot.length > 0 ? { mustNot } : {}),
      ...(tools.length > 0 ? { tools } : {}),
      ...(freshDays !== null ? { freshDays } : {}),
    };
    return Object.keys(brief).length > 0 ? brief : null;
  }

  /** 완료 조건이 꼭 있어야 하는 종류 (P8, docs/운영.md D29): 코드 · 만들기는 Moda가 무엇이 끝인지 정해 맡긴다 */
  static readonly DONE_REQUIRED: readonly string[] = ['code', 'make'];

  /** 코드 · 만들기 하위 작업에 done_when이 없으면 brief_required */
  static assertRequired(orders: readonly { kind: string; brief: TaskBriefPayload | null }[]): void {
    const bare = orders.find(
      (o) => TaskBrief.DONE_REQUIRED.includes(o.kind) && !o.brief?.doneWhen?.length,
    );
    if (bare)
      throw new RuleViolation(
        `${bare.kind} 일은 done_when(완료 조건)을 적어 맡겨요: 무엇이 되면 끝인지`,
      ).because('brief_required');
  }

  /** 작업 payload의 지시서 (없거나 모양이 틀리면 null) */
  static of(payload: unknown): TaskBriefPayload | null {
    const brief = (payload as { brief?: unknown } | null)?.brief;
    return brief && typeof brief === 'object' && !Array.isArray(brief)
      ? (brief as TaskBriefPayload)
      : null;
  }

  private static lines(list: readonly string[] | null): string[] {
    return (list ?? []).map((l) => l.trim()).filter((l) => l !== '');
  }
}
