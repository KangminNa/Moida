import type { RequestFields } from '../../../apps/server/src/plugin-api';
import type { ForgeLineComment } from './forge-review.gateway';

type Severity = 'must' | 'should' | 'nit';
type Side = 'LEFT' | 'RIGHT';

/**
 * PR 검토가 찾은 것 하나 (K3b-2): 파일 · 줄 · 심각도 · 까닭. must(합치면 안 됨) · should(고치는 편이 맞음) · nit(작은 것).
 * 고칠 말(돌려보내기) · 승인 카드 · GitHub 줄 댓글이 같은 모양을 쓴다
 */
export class ReviewFinding {
  /** 한 검토에 이만큼까지 */
  static readonly MAX = 30;
  private static readonly SEVERITIES: readonly Severity[] = ['must', 'should', 'nit'];
  private static readonly LINE_MAX = 1_000_000;

  constructor(
    readonly path: string,
    readonly line: number | null,
    readonly startLine: number | null,
    readonly side: Side,
    readonly severity: Severity,
    readonly body: string,
  ) {}

  /** 도구 입력 한 칸 (모양 검사. 틀리면 그 칸의 이름으로 모인다) */
  static from(f: RequestFields): ReviewFinding {
    const path = f.text('path', 300);
    const line = f.optionalInteger('line', 1, ReviewFinding.LINE_MAX);
    const start = f.optionalInteger('start_line', 1, ReviewFinding.LINE_MAX);
    const side = f.optionalText('side', 5) ?? 'RIGHT';
    const severity = f.text('severity', 6);
    if (side !== 'LEFT' && side !== 'RIGHT') f.reject('side', 'LEFT · RIGHT 중 하나예요');
    if (!(ReviewFinding.SEVERITIES as readonly string[]).includes(severity))
      f.reject('severity', 'must · should · nit 중 하나예요');
    if (start !== null && (line === null || start >= line))
      f.reject('start_line', 'line보다 앞의 줄이어야 해요 (여러 줄일 때만)');
    return new ReviewFinding(
      path.replace(/^\/+/, ''),
      line,
      start,
      side as Side,
      severity as Severity,
      f.text('body', 1000),
    );
  }

  /** 저장한 줄(jsonb)에서. 모양이 틀린 칸은 건너뛴다 */
  static listOf(raw: unknown): ReviewFinding[] {
    if (!Array.isArray(raw)) return [];
    return raw.flatMap((r) => {
      const v = r as Record<string, unknown>;
      if (typeof v.path !== 'string' || typeof v.body !== 'string') return [];
      const severity = ReviewFinding.SEVERITIES.find((s) => s === v.severity) ?? 'nit';
      return [
        new ReviewFinding(
          v.path,
          typeof v.line === 'number' ? v.line : null,
          typeof v.start_line === 'number' ? v.start_line : null,
          v.side === 'LEFT' ? 'LEFT' : 'RIGHT',
          severity,
          v.body,
        ),
      ];
    });
  }

  /** 합치기 전에 고쳐야 하는 지적인가 (fix 판정의 근거) */
  blocks(): boolean {
    return this.severity !== 'nit';
  }

  /** 사람 · 에이전트가 읽는 한 줄: [must] src/a.ts:10 까닭 */
  label(): string {
    const where =
      this.line === null
        ? this.path
        : `${this.path}:${this.startLine ? `${this.startLine}-` : ''}${this.line}`;
    return `[${this.severity}] ${where} ${this.body}`;
  }

  /** GitHub 줄 댓글. 줄이 없는 지적은 리뷰 본문에만 */
  toLine(): ForgeLineComment | null {
    if (this.line === null) return null;
    return {
      path: this.path,
      line: this.line,
      side: this.side,
      ...(this.startLine ? { start_line: this.startLine, start_side: this.side } : {}),
      body: `**${this.severity}** ${this.body}`,
    };
  }

  toJSON() {
    return {
      path: this.path,
      line: this.line,
      start_line: this.startLine,
      side: this.side,
      severity: this.severity,
      body: this.body,
    };
  }

  /** 원래 코드 일에 돌려보낼 고칠 말: 회차 · 요약 · must · should (nit는 참고로 끝에) */
  static note(round: number, summary: string, findings: readonly ReviewFinding[]): string {
    const ordered = [...findings].sort(
      (a, b) =>
        ReviewFinding.SEVERITIES.indexOf(a.severity) - ReviewFinding.SEVERITIES.indexOf(b.severity),
    );
    return [
      `PR 검토 ${round}회차에서 고칠 것이 나왔어요. 같은 브랜치에서 고쳐 다시 올려 주세요.`,
      summary,
      ...ordered.map((f) => `- ${f.label()}`),
    ].join('\n');
  }
}
