/** 컴퓨터 하나를 사람이 마지막으로 쓴 때. using이면 지금 쓰는 중 */
export interface DeskUse {
  readonly at: Date;
  readonly using: boolean;
}

// 사람이 자리를 비웠는가 (2026-12-31, docs/허브.md 5p-8 · 5p-9). 사람은 한 명이고 컴퓨터는 여럿이라 모두를 함께 본다.
// biome-ignore lint/complexity/noStaticOnlyClass: 판단 한 곳
export class DeskUsePolicy {
  static readonly AWAY_MS = 3 * 60_000;

  /** 자리를 비운 것으로 치는 때. 쓰는 중이면 null, 쓰는지 알리는 컴퓨터가 없으면 unknown */
  static awayAt(uses: readonly DeskUse[], unknown: Date): Date | null {
    if (uses.some((u) => u.using)) return null;
    if (uses.length === 0) return unknown;
    return new Date(Math.max(...uses.map((u) => u.at.getTime())) + DeskUsePolicy.AWAY_MS);
  }
}
