import { type DeskUse, DeskUsePolicy } from '../../platform';
import type { DirectSession } from './hub-direct.view';

// 직접 연 세션의 알림을 언제 보내는가 (2026-12-31, docs/허브.md 5p-8). 자리를 비웠는지는 DeskUsePolicy가 센다.
// - 답을 기다림: 어느 컴퓨터도 3분 동안 쓰지 않았을 때
// - 끝남 · 오류로 멈춤: 끝난 뒤로 컴퓨터를 만졌으면 본 것이라 보내지 않는다
// - 쓰는지 알리는 컴퓨터가 없으면 3분만 기다렸다 보낸다: 놓치는 것보다 한 번 더 오는 쪽이 낫다
// biome-ignore lint/complexity/noStaticOnlyClass: 판단 한 곳
export class AwayPolicy {
  private static readonly TOLD: readonly DirectSession['state'][] = ['wait', 'done', 'fail'];

  /** 보낼 때. 지금은 보낼 것이 아니면 null (누가 컴퓨터를 쓰거나 내려놓을 때 다시 묻는다) */
  static due(state: DirectSession['state'], heard: Date, uses: readonly DeskUse[]): Date | null {
    if (!AwayPolicy.TOLD.includes(state)) return null;
    const unknown = new Date(heard.getTime() + DeskUsePolicy.AWAY_MS);
    if (state !== 'wait' && uses.some((u) => u.at > heard)) return null;
    return DeskUsePolicy.awayAt(uses, unknown);
  }
}
