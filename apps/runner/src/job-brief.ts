import type { Json } from './json';
import type { PromptPack } from './prompt-pack';

/**
 * 맡긴 쪽이 정한 지시서 (payload.brief, Moda 2 S4a): 목표 · 완료 조건 · 하지 말 것 · 쓸 도구 · 자료의 기간.
 * 서버(TaskBrief)가 거른 값이고 칸은 모두 선택이다. 검증 일은 완료 조건을 그대로 기준으로 쓴다 (틀 brief)
 */
export class JobBrief {
  constructor(
    readonly goal: string,
    readonly doneWhen: readonly string[],
    readonly mustNot: readonly string[],
    readonly tools: readonly string[],
    readonly freshDays: number | null,
    /** 대표의 설계에서 이 일이 맡은 단계 (payload.step, 2026-12-08 설계 먼저): "2단계 · 무엇 · 왜". 없으면 null */
    readonly step: string | null = null,
  ) {}

  static from(payload: Json): JobBrief | null {
    if (!payload.field('brief') && !payload.field('step')) return null;
    const b = payload.child('brief');
    const brief = new JobBrief(
      b.optionalText('goal') ?? '',
      b.texts('doneWhen'),
      b.texts('mustNot'),
      b.texts('tools'),
      b.optionalNumber('freshDays'),
      JobBrief.stepOf(payload),
    );
    const empty =
      !brief.goal &&
      brief.doneWhen.length === 0 &&
      brief.mustNot.length === 0 &&
      brief.tools.length === 0 &&
      brief.freshDays === null &&
      brief.step === null;
    return empty ? null : brief;
  }

  /** 설계의 단계 한 줄: 번호 · 무엇을 · 왜 (목표는 완료 조건으로 이미 온다) */
  private static stepOf(payload: Json): string | null {
    if (!payload.field('step')) return null;
    const s = payload.child('step');
    const n = s.optionalNumber('n');
    const what = s.optionalText('what');
    if (n === null || !what) return null;
    const why = s.optionalText('why');
    return `${n}단계 · ${what}${why ? ` (왜: ${why})` : ''}`;
  }

  /** 지시문 단락 (틀 brief) */
  part(prompts: PromptPack): string {
    const list = (lines: readonly string[]) => lines.map((line) => `- ${line}`).join('\n') || null;
    return prompts.fill('brief', {
      goal: this.goal || null,
      doneWhen: list(this.doneWhen),
      mustNot: list(this.mustNot),
      tools: this.tools.join(' · ') || null,
      freshDays: this.freshDays === null ? null : String(this.freshDays),
      step: this.step,
    });
  }
}
