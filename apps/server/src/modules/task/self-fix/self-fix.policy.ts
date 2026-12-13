import type { ErrorMarkView } from '../../platform';

// Moida 고치기 (2026-12-12): 모인 오류 가운데 Moda에게 맡길 것을 고르고, 맡길 글을 만든다. 상태 없음.
// 고치는 일(self_fix)이 열려 있으면 기다리고, 하루(24시간)에 DAILY_MAX개까지. 오류의 회차마다 일 하나(요청 id)
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 모음
export class SelfFixPolicy {
  static readonly KIND = 'self_fix';
  private static readonly PREFIX = 'self-fix:';
  static readonly DAILY_MAX = 3;
  /** 한 번에 살펴볼 열린 오류 수 */
  static readonly LOOK = 20;
  static readonly DAY_MS = 86_400_000;
  /** 오류로 모으지 않는 일: 에이전트 없는 확인 · 로그인(바깥 탓)과 고치기 일 자신(고리) */
  private static readonly QUIET_KINDS: readonly string[] = [
    'ai_test',
    'ai_signin',
    'tool_check',
    SelfFixPolicy.KIND,
  ];

  static requestIdOf(mark: ErrorMarkView): string {
    return `${SelfFixPolicy.PREFIX}${mark.id}:${mark.round}`;
  }

  /** 이번에 맡길 오류 하나. 열린 고치기 일이 있거나 하루 한도에 닿았으면 null */
  static pick(
    marks: readonly ErrorMarkView[],
    open: number,
    today: number,
    asked: ReadonlySet<string>,
  ): ErrorMarkView | null {
    if (open > 0 || today >= SelfFixPolicy.DAILY_MAX) return null;
    return marks.find((m) => !asked.has(SelfFixPolicy.requestIdOf(m))) ?? null;
  }

  /** 실패한 일을 오류로 모으는가 */
  static notes(kind: string | null): boolean {
    return kind !== null && !SelfFixPolicy.QUIET_KINDS.includes(kind);
  }

  /** 일 요청(task.task.requested)의 내용: 오류의 회차마다 요청 id 하나, 보통 일보다 뒤에 */
  static requestOf(
    mark: ErrorMarkView,
    projectId: string,
    repoId: string,
  ): Record<string, unknown> {
    return {
      requestId: SelfFixPolicy.requestIdOf(mark),
      kind: SelfFixPolicy.KIND,
      title: `오류 고치기 · ${mark.toJSON().place}`.slice(0, 200),
      instruction: SelfFixPolicy.instructionOf(mark, projectId, repoId),
      payload: { markId: mark.id, projectId, repoId },
      priority: -1,
    };
  }

  /** 맡길 일의 지시: 자료 줄만 (할 일은 스킬 moida-self-fix에 있다) */
  private static instructionOf(mark: ErrorMarkView, projectId: string, repoId: string): string {
    const m = mark.toJSON();
    return [
      `project_id: ${projectId}`,
      `repo_id: ${repoId}`,
      `error_mark_id: ${m.id}`,
      `source: ${m.source}`,
      `place: ${m.place}`,
      `code: ${m.code}`,
      `count: ${m.count}`,
      `round: ${m.round}`,
      `message: ${m.message}`,
      ...(m.stack ? ['stack:', m.stack] : []),
    ].join('\n');
  }
}
