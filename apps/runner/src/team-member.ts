import type { Json } from './json';
import type { PromptPack } from './prompt-pack';

/**
 * 대표가 일을 맡길 수 있는 에이전트 한 명 (위임, 팀은 2026-11-21에 없앴다). 서버가 계산한 에이전트 정보(D1, 2026-11-17)를 함께 받는다:
 * 쥔 일 수 · 최근 7일의 끝냄 · 실패 · 고쳐 달라 · 반려 수 · AI 도구 · 커넥터 · 성적표
 */
export class TeamMember {
  constructor(
    readonly agentId: string,
    readonly name: string,
    readonly role: string,
    readonly status: string,
    readonly kinds: readonly string[],
    /** 정해진 러너(관리자의 컴퓨터일 수 있음)에서만 일한다: 그 컴퓨터의 폴더를 읽는 일은 이 팀원에게 */
    readonly bound = false,
    readonly tool = '',
    /** 대기 · 실행 · 기다림인 작업 수 */
    readonly open = 0,
    /** 최근 7일: 끝냄 · 실패 · 결재에서 고쳐 달라거나 반려된 수 */
    readonly done = 0,
    readonly failed = 0,
    readonly revised = 0,
    /** 허락받았고 켜진 커넥터 */
    readonly connectors: readonly string[] = [],
    /** 최근 30일 성적표 한 줄 (2026-11-20, 예: "첫 판정 통과 3/4 · 평균 고친 횟수 0.25"). 판정 · 결정이 없으면 null */
    readonly score: string | null = null,
    /** 역할 에이전트의 열쇠 (delegate_task의 role, 2026-11-28). 예전 에이전트는 null */
    readonly preset: string | null = null,
    /** 엔진별 최근 30일 한 줄 (2026-11-28 대표가 엔진을 고른다, 예: "gemini(지금 가능) 끝냄 3 · 실패 0 · 고쳐 달라 1 · 일 하나에 토큰 1200 · 12분"). 없으면 null */
    readonly engines: string | null = null,
  ) {}

  static from(raw: Json): TeamMember {
    const recent = raw.child('recent');
    return new TeamMember(
      raw.text('agent_id'),
      raw.text('name'),
      raw.text('role'),
      raw.text('status'),
      raw.texts('kinds'),
      raw.flag('bound'),
      raw.text('tool'),
      raw.number('open'),
      recent.number('done'),
      recent.number('failed'),
      recent.number('revised'),
      raw.texts('connectors'),
      TeamMember.scoreLine(raw.child('scorecard')),
      raw.optionalText('preset'),
      TeamMember.engineLine(raw.list('engines')),
    );
  }

  /**
   * 엔진별 성적 (서버가 이 에이전트의 일을 실제로 돈 엔진으로 나눠 셈, 2026-11-28): 지금 돌릴 러너가 있는지 · 끝냄 · 실패 ·
   * 고쳐 달라거나 반려 · 끝낸 일 하나의 토큰 · 걸린 분. 기록이 없는 엔진은 "기록 없음"
   */
  private static engineLine(rows: readonly Json[]): string | null {
    const lines = rows.map((row) => {
      const live = row.flag('live') ? '(지금 가능)' : '(러너 없음)';
      const done = row.number('done');
      const failed = row.number('failed');
      if (done + failed === 0) return `${row.text('engine')}${live} 기록 없음`;
      const tokens = row.optionalNumber('tokens_per_done');
      const minutes = row.optionalNumber('minutes_per_done');
      return [
        `${row.text('engine')}${live} 끝냄 ${done}`,
        `실패 ${failed}`,
        `고쳐 달라 · 반려 ${row.number('revised')}`,
        row.optionalNumber('passed') !== null ? `한 번에 통과 ${row.optionalNumber('passed')}` : '',
        tokens !== null ? `일 하나에 토큰 ${tokens}` : '',
        minutes !== null ? `${minutes}분` : '',
      ]
        .filter(Boolean)
        .join(' · ');
    });
    return lines.length > 0 ? lines.join('; ') : null;
  }

  /**
   * 성적표 한 줄 (서버가 판정 · 관리자 결정 · 토큰으로 계산, 2026-11-20): 첫 판정 통과 · 평균 고친 횟수 · 관리자가 고쳐
   * 달라거나 반려한 수 · 끝낸 일 하나에 든 토큰. 셀 것이 없으면 null
   */
  private static scoreLine(card: Json): string | null {
    const judged = card.number('judged');
    const decided = card.number('decided');
    const fixes = card.optionalNumber('avg_fixes');
    const tokens = card.optionalNumber('tokens_per_done');
    const finished = card.optionalNumber('finished') ?? 0;
    const rate = card.optionalNumber('pass_rate');
    const parts = [
      finished > 0
        ? `한 번에 통과 ${card.optionalNumber('passed') ?? 0}/${finished}${rate !== null ? ` (${rate}%)` : ''}`
        : '',
      judged > 0 ? `첫 판정 통과 ${card.number('first_pass')}/${judged}` : '',
      fixes !== null ? `평균 고친 횟수 ${fixes}` : '',
      decided > 0 ? `관리자 반려 · 고쳐 달라 ${card.number('sent_back')}/${decided}` : '',
      tokens !== null ? `일 하나에 토큰 ${tokens}` : '',
    ].filter(Boolean);
    return parts.length > 0 ? parts.join(' · ') : null;
  }

  /** 지시문의 한 줄 (틀 member). 역할은 첫 줄만 */
  line(prompts: PromptPack): string {
    return prompts.fill('member', {
      name: this.name,
      id: this.agentId,
      preset: this.preset,
      role: this.role.split('\n')[0]?.trim() ?? '',
      kinds: this.kinds.join(', '),
      tool: this.tool,
      open: this.open,
      done: this.done,
      failed: this.failed,
      revised: this.revised,
      connectors: this.connectors.join(', '),
      score: this.score,
      engines: this.engines,
      paused: this.status === 'paused',
      bound: this.bound,
    });
  }
}
