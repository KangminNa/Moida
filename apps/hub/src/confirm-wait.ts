import type { Confirm, ConfirmAnswer, ConfirmQuestion } from './hands';
import { brief, type Emit } from './script';

// 확인 창 하나를 묻고 그 기다림을 알린다 (H3c, docs/허브.md 8g장): confirm.wait {step, what, until} → confirm.done {step, result}.
// 답은 예 · 아니오 · 시간 지남. 시간이 지났는지는 마지막 물음만 기억한다 (거절이 unconfirmed인지 declined인지 가른다)
export class ConfirmWait {
  private last: ConfirmAnswer | 'held' = true;

  constructor(
    private readonly confirm: Confirm,
    private readonly emit: Emit,
    private readonly waitMs: number | undefined,
  ) {}

  /** 마지막 확인이 아무도 누르지 않아 시간이 지나 끝났는가 */
  get timedOut(): boolean {
    return this.last === 'timeout' || this.last === 'held';
  }

  /** 아무도 누르지 않아 끝날 때 Moda가 읽는 말 */
  get left(): string {
    return this.last === 'held'
      ? '사람이 자리에 없어 누르기 직전에 멈춰 두었어요. 돌아와서 앱에서 누르면 그때 해요. 다른 길로 하거나 다시 시키지 말고 여기서 끝내요 (스케줄이 맡긴 일이면 run_result held)'
      : '그 컴퓨터에서 확인하지 않았어요 (자리에 없었어요)';
  }

  /** 동작 하나를 시작할 때 앞의 기억을 지운다 */
  reset(): void {
    this.last = true;
  }

  async ask(step: number, question: ConfirmQuestion): Promise<boolean> {
    const ms = this.waitMs;
    this.emit('confirm.wait', {
      step,
      what: brief(question.what, 200),
      ...(ms ? { until: new Date(Date.now() + ms).toISOString() } : {}),
    });
    const answer = await this.confirm.ask(question);
    this.last = answer;
    const result = answer === true ? 'yes' : this.timedOut ? 'timeout' : 'no';
    this.emit('confirm.done', { step, result });
    return answer === true;
  }
}
