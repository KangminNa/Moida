import type { Confirm, ConfirmAnswer, ConfirmQuestion } from './hands';
import { brief, type Emit } from './script';

// 확인 창 하나를 묻고 그 기다림을 알린다 (H3c, docs/허브.md 8g장): confirm.wait {step, what, until} → confirm.done {step, result}.
// 답은 예 · 아니오 · 시간 지남. 시간이 지났는지는 마지막 물음만 기억한다 (거절이 unconfirmed인지 declined인지 가른다)
export class ConfirmWait {
  private lastTimedOut = false;

  constructor(
    private readonly confirm: Confirm,
    private readonly emit: Emit,
    private readonly waitMs: number | undefined,
  ) {}

  /** 마지막 확인이 아무도 누르지 않아 시간이 지나 끝났는가 */
  get timedOut(): boolean {
    return this.lastTimedOut;
  }

  /** 동작 하나를 시작할 때 앞의 기억을 지운다 */
  reset(): void {
    this.lastTimedOut = false;
  }

  async ask(step: number, question: ConfirmQuestion): Promise<boolean> {
    const ms = this.waitMs;
    this.emit('confirm.wait', {
      step,
      what: brief(question.what, 200),
      ...(ms ? { until: new Date(Date.now() + ms).toISOString() } : {}),
    });
    const answer: ConfirmAnswer = await this.confirm.ask(question);
    const result = answer === true ? 'yes' : answer === 'timeout' ? 'timeout' : 'no';
    this.emit('confirm.done', { step, result });
    this.lastTimedOut = answer === 'timeout';
    return answer === true;
  }
}
