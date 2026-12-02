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
  ) {}

  static from(payload: Json): JobBrief | null {
    if (!payload.field('brief')) return null;
    const b = payload.child('brief');
    const brief = new JobBrief(
      b.optionalText('goal') ?? '',
      b.texts('doneWhen'),
      b.texts('mustNot'),
      b.texts('tools'),
      b.optionalNumber('freshDays'),
    );
    const empty =
      !brief.goal &&
      brief.doneWhen.length === 0 &&
      brief.mustNot.length === 0 &&
      brief.tools.length === 0 &&
      brief.freshDays === null;
    return empty ? null : brief;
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
    });
  }
}
