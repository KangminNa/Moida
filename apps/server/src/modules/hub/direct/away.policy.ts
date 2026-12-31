import type { DirectSession } from './hub-direct.view';

/** 컴퓨터 하나를 사람이 마지막으로 쓴 때. using이면 지금 쓰는 중 */
export interface Touch {
  readonly at: Date;
  readonly using: boolean;
}

// 직접 연 세션의 알림을 언제 보내는가 (2026-12-31, docs/허브.md 5p-8). 사람은 한 명이고 컴퓨터는 여럿이라 모두를 함께 본다.
// - 답을 기다림: 어느 컴퓨터도 AWAY_MS 동안 쓰지 않았을 때
// - 끝남 · 오류로 멈춤: 끝난 뒤로 컴퓨터를 만졌으면 본 것이라 보내지 않는다
// - 쓰는지 알리는 컴퓨터가 없으면 AWAY_MS만 기다렸다 보낸다: 놓치는 것보다 한 번 더 오는 쪽이 낫다
// biome-ignore lint/complexity/noStaticOnlyClass: 판단 한 곳
export class AwayPolicy {
  static readonly AWAY_MS = 3 * 60_000;
  private static readonly TOLD: readonly DirectSession['state'][] = ['wait', 'done', 'fail'];

  /** 보낼 때. 지금은 보낼 것이 아니면 null (누가 컴퓨터를 쓰거나 내려놓을 때 다시 묻는다) */
  static due(state: DirectSession['state'], heard: Date, touches: readonly Touch[]): Date | null {
    if (!AwayPolicy.TOLD.includes(state)) return null;
    if (touches.some((t) => t.using)) return null;
    const last = touches.length ? Math.max(...touches.map((t) => t.at.getTime())) : heard.getTime();
    if (state !== 'wait' && last > heard.getTime()) return null;
    return new Date(last + AwayPolicy.AWAY_MS);
  }
}
