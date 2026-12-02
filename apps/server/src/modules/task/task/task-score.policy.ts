import type { Sql } from '../../platform';

// 재기 하나 (Moida 2 S4a, docs/운영.md 6장): 끝난 일 하나의 성적을 정하는 한 곳. 주 지표는 한 번에 통과(관리자가 돌려보내지 않고
// 끝낸 일)이고, 에이전트 성적표 · 엔진별 성적 · 팀원 정보 · 스킬 버전 성적 · 역할의 스킬 점수 · 스킬 제안이 모두 이 기준으로 센다.
// 돌려보냄 = 관리자(검수자가 아닌)가 그 일의 결재를 수정 요청 · 반려한 것. 결과 카드 고르기 · 로그인했어요 · 허용 출처 · 같이 하기는
// 품질이 아니라 뺀다. 끝난 일이 적으면 비율이 흔들려 판단을 미룬다. 상태 없음
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 기준 한 곳. 성적을 읽는 Repository · Query가 쓴다
export class TaskScore {
  /** 성적의 기간 (일): 판정 · 관리자 결정은 드물어 일주일로는 비율이 흔들린다 */
  static readonly DAYS = 30;
  /** 이보다 적게 끝났으면 "판단 보류" */
  static readonly MIN_FINISHED = 5;
  /** 돌려보냄에서 빼는 동작 (품질이 아님) */
  static readonly SKIP: readonly string[] = [
    'task.chat.result',
    'browser.site.login',
    'browser.site.origins',
    'browser.site.help',
  ];
  private static readonly DAY_MS = 86_400_000;

  static since(now: Date, days = TaskScore.DAYS): Date {
    return new Date(now.getTime() - days * TaskScore.DAY_MS);
  }

  static settled(finished: number): boolean {
    return finished >= TaskScore.MIN_FINISHED;
  }

  /** 끝난 일(끝냄 + 실패) 가운데 한 번에 통과한 몫 (%). 끝난 일이 적으면 null */
  static rate(s: { done: number; failed: number; first_pass: number }): number | null {
    const finished = s.done + s.failed;
    return TaskScore.settled(finished) ? Math.round((s.first_pass / finished) * 100) : null;
  }

  /** SQL 조건: 결재 줄(alias)이 관리자의 돌려보냄인가 */
  static sentBackWhere(sql: Sql, alias: string) {
    return sql`NOT ${sql(`${alias}.agent_decided`)}
      AND ${sql(`${alias}.status`)} IN ('revision_requested', 'rejected')
      AND ${sql(`${alias}.action`)} <> ALL(${[...TaskScore.SKIP]}::text[])`;
  }

  /** SQL 조건: 일(alias)이 실제 일인가 (골든 과제를 다시 돌린 일 · 그 채점은 성적에서 뺀다, Moda 2 S4a) */
  static real(sql: Sql, alias: string) {
    return sql`coalesce(${sql(`${alias}.request_id`)}, '') NOT LIKE 'golden:%'`;
  }

  /** SQL 값(int): 그 일(taskId는 일 id 칸, 예 't.id')을 관리자가 돌려보낸 수 */
  static sentBack(sql: Sql, taskId: string) {
    return sql`(SELECT count(*) FROM task.approvals sb
      WHERE sb.task_id = ${sql(taskId)} AND ${TaskScore.sentBackWhere(sql, 'sb')})::int`;
  }
}
