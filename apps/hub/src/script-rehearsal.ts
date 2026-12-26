import { DANGEROUS, HandError, type HandFailCode, modeOf, type Verb } from './hands';
import type { ExactStep } from './l2';
import type { Denial, Hand, Mode } from './permits';
import type { RunDeps } from './run-deps';
import type { ScriptSpec, StepSpec } from './script';

// 손을 대지 않는 두 길 (docs/허브.md 5g장). dryRun은 할 일 · 대상 · 권한만 모으고(plan),
// 미리 보기 모드(H4h)는 쓰기 동작을 하지 않고 대상만 표시한 뒤 넘긴다(previewed)

/** 단계 하나의 실패. code는 step.fail의 code */
export class StepFail extends Error {
  constructor(
    readonly code:
      | Denial
      | HandFailCode
      | 'unknown_verb'
      | 'expect'
      | 'error'
      | 'stuck'
      | 'repeat'
      | 'unconfirmed'
      | 'owner_only',
    message: string,
  ) {
    super(message);
  }
}

/** 결과에 싣는 넘긴 동작의 수 한도 */
const PREVIEWED_MAX = 50;

export class Rehearsal {
  readonly plan: unknown[] = [];
  private readonly previewed: { hand: string; verb: string; target: string | null }[] = [];

  constructor(
    private readonly scriptId: string,
    private readonly scope: ScriptSpec['scope'],
    private readonly deps: RunDeps,
  ) {}

  /** dryRun: 손을 대지 않고 동작 · 대상 · 권한(read로 본다) · 확인 여부만 */
  async rehearse(step: Extract<StepSpec, { kind: 'exact' }>): Promise<void> {
    const verb = this.deps.hands.verb(step.hand, step.verb);
    if (!verb) throw new StepFail('unknown_verb', `${step.hand}.${step.verb}는 없는 동작이에요`);
    const args = step.args ?? {};
    const target = verb.target(args);
    const denial = this.deps.permits().deny(this.scope, step.hand, target, 'read');
    if (denial) throw new StepFail(denial, `${step.hand} ${target ?? '(전체)'} read`);
    const mode = modeOf(verb, args);
    const writeDenial = this.deps.permits().deny(this.scope, step.hand, target, mode);
    const allows = (to: string, m: Mode = 'read', hand: Hand = step.hand) =>
      this.deps.permits().deny(this.scope, hand, to, m) === null;
    this.plan.push({
      hand: step.hand,
      verb: step.verb,
      target,
      mode,
      allowed: writeDenial === null,
      confirm: DANGEROUS.test(step.verb) || (await verb.confirm(args, { allows })),
    });
  }

  /**
   * 미리 보기 모드: 대상만 표시하고 넘긴다. 사람이 마우스를 움직이면(human_input) 그대로 멈춘다.
   * 표시를 못 해도(대상 없음) 넘긴 동작으로 남는다
   */
  async preview(
    step: ExactStep,
    verb: Verb,
    args: Readonly<Record<string, unknown>>,
    target: string | null,
    signal: AbortSignal,
  ): Promise<void> {
    this.previewed.push({ hand: step.hand, verb: step.verb, target });
    const none = async () => false;
    try {
      await verb.show?.(args, {
        signal,
        scriptId: this.scriptId,
        allows: () => false,
        site: () => false,
        ask: none,
      });
    } catch (error) {
      if (error instanceof HandError && error.code === 'human_input')
        throw new StepFail(error.code, error.message);
    }
  }

  /** 결과에 더할 previewed (없으면 빈 것) */
  skipped(): { previewed?: unknown[] } {
    return this.previewed.length > 0 ? { previewed: this.previewed.slice(0, PREVIEWED_MAX) } : {};
  }
}
