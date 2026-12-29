import { ALONE, type Lane } from './acting-lock';
import { ConfirmWait } from './confirm-wait';
import { type ConfirmDetail, DANGEROUS, HandError, modeOf, type VerbContext } from './hands';
import type { ExactStep } from './l2';
import { type Hand, Permits } from './permits';
import { RepeatGuard } from './repeat-guard';
import { RETRY, type RunDeps, RunEnd, STOP } from './run-deps';
import { brief, type EndStatus, type ScriptSpec, type StepSpec } from './script';
import { Rehearsal, StepFail } from './script-rehearsal';
import { StepLabel } from './step-label';

// 스크립트 하나를 돈다 (docs/허브.md 1 · 2 · 5 · 6장). exact 단계는 모델 없이(L1) 바로 하고 expect를 OS 상태로 본다.
// 맞지 않으면 retries만큼 다시, 그래도 아니면 L2, 그래도 아니면 Moda에게 묻는다(escalate → reply).
// intent 단계는 L2가 한 턴에 명령 6개까지 내고 core가 권한 · 확인을 보며 실행한다.
// 미리 보기(dryRun)는 손을 대지 않고 할 일 · 대상 · 권한만 모은다 (read 권한이면 된다)
// H3c: 손을 대는 스크립트는 닿는 것끼리 차례대로(ActingLock, 기다리면 queued), 같은 동작 4번이면 repeat로 묻고,
// 확인을 기다리는 동안 confirm.wait · 답이 오면 confirm.done을 알린다. 시간이 지난 확인은 unconfirmed(자리에 없음)

export class ScriptRun {
  private readonly abort = new AbortController();
  private steps: StepSpec[];
  private readonly outputs: unknown[] = [];
  /** dryRun의 plan과 미리 보기 모드의 previewed */
  private readonly rehearsal: Rehearsal;
  private l2Turns = 0;
  private readonly repeats = new RepeatGuard();
  /** 이 스크립트가 움직인 손들 (남이 시킨 일의 조건은 이 손의 것만 본다) */
  private readonly acted = new Set<Hand>();
  /** 지금 도는 단계 (confirm.wait의 step) */
  private current = 0;
  /** 확인 창과 그 기다림 알림 (시간이 지난 확인은 손이 declined로 던져도 unconfirmed로 바꾼다) */
  private readonly confirms: ConfirmWait;
  /** 선 줄 */
  private lane: Lane | null = null;
  private answer: ((steps: StepSpec[] | null) => void) | null = null;

  constructor(
    readonly id: string,
    private readonly script: ScriptSpec,
    private readonly dryRun: boolean,
    private readonly deps: RunDeps,
  ) {
    this.steps = [...script.steps];
    this.confirms = new ConfirmWait(deps.confirm, deps.emit, deps.confirmMs);
    this.rehearsal = new Rehearsal(id, script.scope, deps);
  }

  get asking(): boolean {
    return this.answer !== null;
  }

  /** 끝까지 돈다. 끝은 늘 script.end 하나 */
  async run(): Promise<EndStatus> {
    if (!this.dryRun) {
      try {
        await this.line();
      } catch {
        const end = this.abortReason() ?? new RunEnd('stopped', '멈췄어요');
        this.deps.emit('script.end', { status: end.status, summary: end.summary }, { outputs: [] });
        return end.status;
      }
    }
    try {
      return await this.drive();
    } finally {
      this.deps.lock?.release(this.id);
    }
  }

  /** 지금 단계들에 맞는 줄에 선다 */
  private async line(): Promise<void> {
    const { lock, lane, emit } = this.deps;
    this.lane = lane?.(this.steps) ?? ALONE;
    await lock?.take(this.id, this.lane, this.abort.signal, (ahead) => emit('queued', { ahead }));
  }

  /** Moda의 답으로 단계가 바뀌었다: 닿는 곳이 달라졌으면 놓고 다시 선다 */
  private async lineAgain(): Promise<void> {
    if (this.dryRun || !this.lane) return;
    const next = this.deps.lane?.(this.steps) ?? ALONE;
    const { copy, screen, all } = this.lane;
    if (next.copy === copy && next.screen === screen && next.all === all) return;
    this.deps.lock?.release(this.id);
    await this.line();
  }

  /** 차례가 온 뒤: 시간 한도는 여기서부터 잰다 */
  private async drive(): Promise<EndStatus> {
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
      this.deps.hands.settle(this.id);
    }
    const result = this.dryRun
      ? { plan: this.rehearsal.plan }
      : { outputs: this.outputs, ...this.rehearsal.skipped() };
    this.deps.emit('script.end', { status, summary }, result);
    return status;
  }

  /** Moda의 답: 물은 자리부터 이 단계들로 */
  reply(steps: readonly StepSpec[]): void {
    this.answer?.([...steps]);
  }

  /** 멈춤 (서버의 stop, 사람의 멈춤 · 손 움직임) */
  stop(summary = '멈췄어요'): void {
    this.abort.abort(new RunEnd('stopped', summary));
  }

  private async step(i: number): Promise<void> {
    const step = this.steps[i];
    if (!step) return;
    this.live();
    this.current = i;
    this.deps.emit('step.start', { step: i, kind: step.kind, label: StepLabel.of(step) });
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
      if (error.code === 'unconfirmed')
        throw new RunEnd('failed', '그 컴퓨터에서 확인하지 않았어요 (자리에 없었어요)');
      if (STOP.has(error.code)) throw new RunEnd('failed', `권한이 없어요: ${error.message}`);
      // l2_turns 0 (hub_look · hub_act): Moda가 화면을 보며 직접 끌고 가는 짧은 스크립트라 묻지 않고 바로 끝낸다.
      // 물은 채로 두면 허브가 그 스크립트에 묶여 Moda의 다음 hub_look이 줄에 선다
      if (this.script.limits.l2_turns === 0)
        throw new RunEnd('failed', `${error.code}: ${error.message}`);
      await this.escalate(i, error.message);
    }
  }

  /** exact: 해 보고, expect가 맞지 않으면 retries만큼 다시, 그다음 L2 */
  private async exact(i: number, step: Extract<StepSpec, { kind: 'exact' }>): Promise<void> {
    if (this.dryRun) return this.rehearsal.rehearse(step);
    const once = this.deps.hands.verb(step.hand, step.verb)?.once === true;
    const tries = once ? 1 : this.script.limits.retries + 1;
    let failed = `${step.hand}.${step.verb} 뒤 기대(${JSON.stringify(step.expect)})가 맞지 않아요`;
    let code: StepFail['code'] = 'expect';
    for (let t = 0; t < tries; t++) {
      try {
        await this.act(step, t > 0);
      } catch (error) {
        if (!(error instanceof StepFail) || !RETRY.has(error.code)) throw error;
        failed = `${step.hand}.${step.verb}: ${error.code} ${error.message}`;
        code = error.code;
        continue;
      }
      if (!step.expect || (await this.matches(step.expect))) return;
    }
    if (!this.deps.l2.ready || this.script.limits.l2_turns === 0) throw new StepFail(code, failed);
    await this.intent(i, failed, step.expect);
  }

  /** intent (또는 막힌 exact): L2가 명령을 내고 core가 한다 */
  private async intent(i: number, task: string, expect: StepSpec['expect']): Promise<void> {
    if (this.dryRun) {
      this.rehearsal.plan.push({ intent: task });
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
          screen: await this.deps.hands.glance(scope.hands, this.abort.signal, this.id),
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
        try {
          await this.act(s);
        } catch (error) {
          // 다시 해 볼 만한 손의 실패는 L2에게 알려 다음 턴에 고치게 한다
          if (!(error instanceof StepFail) || !RETRY.has(error.code)) throw error;
          tried.push(`→ 실패 ${error.code}: ${error.message.slice(0, 200)}`);
          break;
        }
      }
      if (answer.done && (!expect || (await this.matches(expect)))) return;
      if (answer.steps.length === 0 && !answer.done)
        throw new StepFail('stuck', 'L2가 할 일을 내지 않았어요');
    }
    throw new StepFail('stuck', `L2 턴 ${this.script.limits.l2_turns}번을 다 썼어요`);
  }

  /** 명령 하나: 범위 · 권한 · 확인을 보고 실행 */
  private async act(step: ExactStep, retry = false): Promise<void> {
    this.live();
    const verb = this.deps.hands.verb(step.hand, step.verb);
    if (!verb) throw new StepFail('unknown_verb', `${step.hand}.${step.verb}는 없는 동작이에요`);
    const guest = this.deps.guest;
    if (guest !== undefined && verb.ownerOnly)
      throw new StepFail('owner_only', `${step.hand}.${step.verb}는 이 컴퓨터의 주인만 해요`);
    const args = step.args ?? {};
    const target = verb.target(args);
    const mode = modeOf(verb, args);
    const denial = this.deps.permits().deny(this.script.scope, step.hand, target, mode);
    if (denial) throw new StepFail(denial, `${step.hand} ${target ?? '(전체)'} ${mode}`);
    if (this.repeats.blocks(step, retry))
      throw new StepFail(
        'repeat',
        `같은 동작(${step.hand}.${step.verb})을 ${RepeatGuard.LIMIT}번 연달아 하려 해요`,
      );
    if (mode !== 'read' && this.deps.preview?.()) {
      await this.rehearsal.preview(step, verb, args, target, this.abort.signal);
      return this.live();
    }
    this.confirms.reset();
    const ask = async (what: string, detail?: ConfirmDetail): Promise<boolean> => {
      const q = {
        hand: step.hand,
        verb: step.verb,
        what,
        ...(detail ? { detail } : {}),
        target,
        goal: this.script.goal,
        aim: StepLabel.aim(step),
        by: guest,
      };
      const ok = await this.confirms.ask(this.current, q);
      this.live();
      return ok;
    };
    const allows: VerbContext['allows'] = (to, as = 'read', hand = step.hand) =>
      this.deps.permits().deny(this.script.scope, hand, to, as) === null;
    const chat = this.deps.chat?.() ?? this.id;
    const must = DANGEROUS.test(step.verb) || (await verb.confirm(args, { allows, chat }));
    this.live();
    const line = verb.describe?.(args) ?? StepLabel.exact(step);
    if (must && !(await ask(line, verb.detail?.(args)))) {
      const what = `${step.hand}.${step.verb}`;
      if (this.confirms.timedOut)
        throw new StepFail('unconfirmed', `${what}: 그 컴퓨터에서 시간 안에 확인하지 않았어요`);
      throw new StepFail('declined', `${what}를 거절했어요`);
    }
    try {
      const out = await verb.run(args, {
        signal: this.abort.signal,
        scriptId: this.id,
        confirmed: must,
        chat,
        allows,
        site: (url) => Permits.siteIn(this.script.scope, url),
        // 보낼 글도 여기 든다: 사람이 다 보고 누르게 자르지 않는다
        ask: (what) => ask(what),
        sends: this.deps.sends,
        background: this.script.background ?? 'auto',
        turn: ({ say, steps }) =>
          this.deps.emit('l2.turn', { step: this.current, steps, say: brief(say, 80) }),
      });
      this.live();
      this.acted.add(step.hand);
      if (out !== undefined) this.outputs.push(out);
    } catch (error) {
      this.live();
      if (error instanceof StepFail) throw error;
      if (error instanceof HandError) {
        if (error.output !== undefined) this.outputs.push(error.output);
        // 손이 실행 중에 물은 확인(단추 이름 · 폼 제출)이 시간이 지나 끝났으면 unconfirmed
        const code =
          error.code === 'declined' && this.confirms.timedOut ? 'unconfirmed' : error.code;
        throw new StepFail(code, error.message);
      }
      throw new StepFail('error', (error as Error).message);
    }
  }

  /** Moda에게 묻고 답(이어 할 단계)을 기다린다. 멈추면 RunEnd */
  private async escalate(i: number, question: string): Promise<void> {
    this.live();
    const steps = await new Promise<StepSpec[] | null>((resolve) => {
      this.answer = resolve;
      // 멈춤 · 시간 한도(drive의 타이머)는 모두 abort로 온다: 답을 기다리는 동안에도 끝난다
      this.abort.signal.addEventListener('abort', () => resolve(null), { once: true });
      this.deps.emit('escalate', { step: i, question: brief(question, 500) });
    });
    this.answer = null;
    this.live();
    if (steps === null) throw new RunEnd('stopped', '멈췄어요');
    this.steps = [...this.steps.slice(0, i), ...steps];
    await this.lineAgain();
    this.live();
    await this.step(i);
  }

  /** 조건을 잠깐(2초) 기다리며 본다: 화면은 누른 뒤에 늦게 바뀐다 (100ms마다, 모델 없이) */
  private async matches(cond: NonNullable<StepSpec['expect']>): Promise<boolean> {
    const until = Date.now() + (this.deps.expectMs ?? 2000);
    const hands = this.script.scope.hands.filter((hand) => this.mayMatch(hand, cond.path));
    for (;;) {
      if (await this.deps.hands.matches(hands, cond, this.abort.signal, this.id)) return true;
      if (Date.now() >= until || this.abort.signal.aborted) return false;
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  /** 남이 시킨 일의 조건은 이 스크립트가 움직인 손과 허락된 경로만 본다: 조건으로 다른 창 · 파일을 떠볼 수 없게 (O5b) */
  private mayMatch(hand: Hand, path: string | undefined): boolean {
    if (this.deps.guest === undefined) return true;
    if (hand !== 'files' || path === undefined) return this.acted.has(hand);
    const target = this.deps.hands.verb('files', 'stat')?.target({ path }) ?? null;
    return this.deps.permits().deny(this.script.scope, 'files', target, 'read') === null;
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
