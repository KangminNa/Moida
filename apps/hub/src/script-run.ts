import { type Confirm, DANGEROUS, type Hands } from './hands';
import type { ExactStep, L2 } from './l2';
import type { Denial, Permits } from './permits';
import { brief, type Emit, type EndStatus, type ScriptSpec, type StepSpec } from './script';

// 스크립트 하나를 돈다 (docs/허브.md 1 · 2 · 5 · 6장). exact 단계는 모델 없이(L1) 바로 하고 expect를 OS 상태로 본다.
// 맞지 않으면 retries만큼 다시, 그래도 아니면 L2, 그래도 아니면 Moda에게 묻는다(escalate → reply).
// intent 단계는 L2가 한 턴에 명령 6개까지 내고 core가 권한 · 확인을 보며 실행한다.
// 미리 보기(dryRun)는 손을 대지 않고 할 일 · 대상 · 권한만 모은다 (read 권한이면 된다)

export interface RunDeps {
  readonly hands: Hands;
  readonly l2: L2;
  readonly confirm: Confirm;
  /** 지금 권한 (grants가 오면 바뀐다) */
  readonly permits: () => Permits;
  readonly emit: Emit;
}

/** 단계 하나의 실패. code는 step.fail의 code */
class StepFail extends Error {
  constructor(
    readonly code: Denial | 'unknown_verb' | 'declined' | 'expect' | 'error' | 'stuck',
    message: string,
  ) {
    super(message);
  }
}

/** 스크립트를 끝내는 것 (멈춤 · 시간 · 권한) */
class RunEnd extends Error {
  constructor(
    readonly status: EndStatus,
    readonly summary: string,
  ) {
    super(summary);
  }
}

export class ScriptRun {
  private readonly abort = new AbortController();
  private steps: StepSpec[];
  private readonly outputs: unknown[] = [];
  private readonly plan: unknown[] = [];
  private l2Turns = 0;
  private answer: ((steps: StepSpec[] | null) => void) | null = null;

  constructor(
    readonly id: string,
    private readonly script: ScriptSpec,
    private readonly dryRun: boolean,
    private readonly deps: RunDeps,
  ) {
    this.steps = [...script.steps];
  }

  get asking(): boolean {
    return this.answer !== null;
  }

  /** 끝까지 돈다. 끝은 늘 script.end 하나 */
  async run(): Promise<EndStatus> {
    const timer = setTimeout(
      () => this.abort.abort(new RunEnd('failed', '시간을 넘겼어요')),
      this.script.limits.seconds * 1000,
    );
    let status: EndStatus = 'done';
    let summary = this.dryRun ? '미리 보기를 마쳤어요' : '마쳤어요';
    try {
      for (let i = 0; i < this.steps.length; i++) await this.step(i);
      this.live();
      const success = this.script.success;
      if (!this.dryRun && success && !(await this.matches(success)))
        throw new RunEnd('failed', '끝 조건에 맞지 않아요');
    } catch (error) {
      const end = this.abortReason() ?? (error instanceof RunEnd ? error : null);
      status = end?.status ?? 'failed';
      summary = end?.summary ?? `멈췄어요: ${(error as Error).message}`;
    } finally {
      clearTimeout(timer);
    }
    const result = this.dryRun ? { plan: this.plan } : { outputs: this.outputs };
    this.deps.emit('script.end', { status, summary }, result);
    return status;
  }

  /** Moda의 답: 물은 자리부터 이 단계들로 */
  reply(steps: readonly StepSpec[]): void {
    this.answer?.([...steps]);
    this.answer = null;
  }

  /** 멈춤 (서버의 stop, 사람의 멈춤 · 손 움직임) */
  stop(summary = '멈췄어요'): void {
    this.abort.abort(new RunEnd('stopped', summary));
    this.answer?.(null);
    this.answer = null;
  }

  private async step(i: number): Promise<void> {
    const step = this.steps[i];
    if (!step) return;
    this.live();
    this.deps.emit('step.start', { step: i, kind: step.kind });
    const started = Date.now();
    try {
      if (step.kind === 'exact') await this.exact(i, step);
      else await this.intent(i, step.text, step.expect);
      this.deps.emit('step.done', { step: i, ms: Date.now() - started });
    } catch (error) {
      if (!(error instanceof StepFail)) throw error;
      this.deps.emit('step.fail', { step: i, code: error.code, message: brief(error.message) });
      if (error.code === 'paused') throw new RunEnd('stopped', '멈춰 있어요');
      if (error.code === 'declined') throw new RunEnd('stopped', '사람이 거절했어요');
      if (error.code === 'out_of_scope' || error.code === 'no_grant')
        throw new RunEnd('failed', `권한이 없어요: ${error.message}`);
      await this.escalate(i, error.message);
    }
  }

  /** exact: 해 보고, expect가 맞지 않으면 retries만큼 다시, 그다음 L2 */
  private async exact(i: number, step: Extract<StepSpec, { kind: 'exact' }>): Promise<void> {
    if (this.dryRun) return this.rehearse(step);
    const tries = this.script.limits.retries + 1;
    for (let t = 0; t < tries; t++) {
      await this.act(step);
      if (!step.expect || (await this.matches(step.expect))) return;
    }
    const failed = `${step.hand}.${step.verb} 뒤 기대(${JSON.stringify(step.expect)})가 맞지 않아요`;
    if (!this.deps.l2.ready) throw new StepFail('expect', failed);
    await this.intent(i, failed, step.expect);
  }

  /** intent (또는 막힌 exact): L2가 명령을 내고 core가 한다 */
  private async intent(i: number, task: string, expect: StepSpec['expect']): Promise<void> {
    if (this.dryRun) {
      this.plan.push({ intent: task });
      return;
    }
    const tried: string[] = [];
    while (this.l2Turns < this.script.limits.l2_turns) {
      this.live();
      const scope = this.script.scope;
      const started = Date.now();
      const answer = await this.deps.l2.next(
        {
          goal: this.script.goal,
          task,
          screen: await this.deps.hands.glance(scope.hands, this.abort.signal),
          verbs: this.deps.hands.catalog(scope.hands),
          tried,
        },
        this.abort.signal,
      );
      this.l2Turns += 1;
      this.deps.emit('l2.turn', { step: i, ms: Date.now() - started, steps: answer.steps.length });
      if (answer.stuck !== null) throw new StepFail('stuck', answer.stuck);
      for (const s of answer.steps) {
        const line = JSON.stringify(s);
        if (tried.includes(line)) throw new StepFail('stuck', '같은 명령을 다시 내요');
        tried.push(line);
        await this.act(s);
      }
      if (answer.done && (!expect || (await this.matches(expect)))) return;
      if (answer.steps.length === 0 && !answer.done)
        throw new StepFail('stuck', 'L2가 할 일을 내지 않았어요');
    }
    throw new StepFail('stuck', `L2 턴 ${this.script.limits.l2_turns}번을 다 썼어요`);
  }

  /** 명령 하나: 범위 · 권한 · 확인을 보고 실행 */
  private async act(step: ExactStep): Promise<void> {
    this.live();
    const verb = this.deps.hands.verb(step.hand, step.verb);
    if (!verb) throw new StepFail('unknown_verb', `${step.hand}.${step.verb}는 없는 동작이에요`);
    const args = step.args ?? {};
    const target = verb.target(args);
    const denial = this.deps.permits().deny(this.script.scope, step.hand, target, verb.mode);
    if (denial) throw new StepFail(denial, `${step.hand} ${target ?? '(전체)'} ${verb.mode}`);
    if (verb.confirm(args) || DANGEROUS.test(step.verb)) {
      const ok = await this.deps.confirm.ask({
        hand: step.hand,
        verb: step.verb,
        summary: `${this.script.goal} · ${step.hand}.${step.verb} ${target ?? ''}`.trim(),
      });
      this.live();
      if (!ok) throw new StepFail('declined', `${step.hand}.${step.verb}를 거절했어요`);
    }
    try {
      const out = await verb.run(args, this.abort.signal);
      this.live();
      if (out !== undefined) this.outputs.push(out);
    } catch (error) {
      this.live();
      throw new StepFail('error', (error as Error).message);
    }
  }

  /** 미리 보기: 손을 대지 않고 동작 · 대상 · 권한(read로 본다) · 확인 여부만 */
  private rehearse(step: Extract<StepSpec, { kind: 'exact' }>): void {
    const verb = this.deps.hands.verb(step.hand, step.verb);
    if (!verb) throw new StepFail('unknown_verb', `${step.hand}.${step.verb}는 없는 동작이에요`);
    const args = step.args ?? {};
    const target = verb.target(args);
    const denial = this.deps.permits().deny(this.script.scope, step.hand, target, 'read');
    if (denial) throw new StepFail(denial, `${step.hand} ${target ?? '(전체)'} read`);
    const writeDenial = this.deps.permits().deny(this.script.scope, step.hand, target, verb.mode);
    this.plan.push({
      hand: step.hand,
      verb: step.verb,
      target,
      mode: verb.mode,
      allowed: writeDenial === null,
      confirm: verb.confirm(args) || DANGEROUS.test(step.verb),
    });
  }

  /** Moda에게 묻고 답(이어 할 단계)을 기다린다. 멈추면 RunEnd */
  private async escalate(i: number, question: string): Promise<void> {
    this.deps.emit('escalate', { step: i, question: brief(question, 500) });
    const steps = await new Promise<StepSpec[] | null>((resolve) => {
      this.answer = resolve;
    });
    this.live();
    if (steps === null) throw new RunEnd('stopped', '멈췄어요');
    this.steps = [...this.steps.slice(0, i), ...steps];
    await this.step(i);
  }

  private matches(cond: NonNullable<StepSpec['expect']>): Promise<boolean> {
    return this.deps.hands.matches(this.script.scope.hands, cond, this.abort.signal);
  }

  /** 멈췄거나 시간이 지났으면 그 끝을 던진다 */
  private live(): void {
    const reason = this.abortReason();
    if (reason) throw reason;
  }

  private abortReason(): RunEnd | null {
    if (!this.abort.signal.aborted) return null;
    const r: unknown = this.abort.signal.reason;
    return r instanceof RunEnd ? r : new RunEnd('stopped', '멈췄어요');
  }
}
