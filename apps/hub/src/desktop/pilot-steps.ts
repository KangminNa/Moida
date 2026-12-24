import type { PilotAnswer } from './pilot-answer';

// 단계로 나눈 일 (D1b, docs/허브.md 5m장). 어디까지 끝났는지를 모델이 바뀌어도, 막혀서 Moda에게 돌아가도 잃지 않는다:
// 최근 기록만 넘기면 긴 일의 앞 단계가 빠져, 이미 한 것을 다시 하거나 처음부터 다시 맡기게 된다

export interface PilotStep {
  readonly do: string;
  /** 끝난 모습 */
  readonly until: string | null;
}

export const STEPS_MAX = 8;

export class PilotSteps {
  /** 끝난 단계의 수 */
  private ended = 0;

  constructor(private readonly steps: readonly PilotStep[]) {}

  /** 스크립트의 인자에서. 모양은 서버(HubDoInput) · 로컬 MCP가 이미 보았다 */
  static read(raw: unknown): PilotStep[] {
    if (!Array.isArray(raw)) return [];
    return raw.slice(0, STEPS_MAX).flatMap((one) => {
      const { do: what, until } = (one ?? {}) as Record<string, unknown>;
      if (typeof what !== 'string' || !what.trim()) return [];
      return [{ do: what.trim(), until: typeof until === 'string' ? until.trim() || null : null }];
    });
  }

  /** 모델이 지금 하는 단계를 적었다: 그 앞은 끝난 것이다. 앞 단계가 덜 된 것을 보면 되돌아간다 */
  add(plan: PilotAnswer | null): void {
    if (plan?.step) this.ended = Math.min(plan.step, this.steps.length) - 1;
    if (plan?.done && plan.acts.length === 0) this.ended = this.steps.length;
  }

  /** 모델에게 주는 줄. again은 앞의 모델이 하다가 멈춘 일 */
  lines(again: boolean): string[] {
    if (this.steps.length === 0) return [];
    const mark = (i: number) => {
      if (i < this.ended) return ' [끝남]';
      if (i > this.ended) return '';
      return again ? ' [하다가 멈춤: 어디까지 됐는지 화면에서 먼저 확인]' : ' [지금]';
    };
    return [
      '단계:',
      ...this.steps.map(
        (s, i) => `${i + 1}.${mark(i)} ${s.do}${s.until ? ` → 끝난 모습: ${s.until}` : ''}`,
      ),
    ];
  }

  /** 결과에 싣는 것: 남은 것만 다시 맡길 수 있게 */
  view(): Record<string, unknown> {
    if (this.steps.length === 0) return {};
    return { steps: { done: this.ended, left: this.steps.slice(this.ended).map((s) => s.do) } };
  }
}
