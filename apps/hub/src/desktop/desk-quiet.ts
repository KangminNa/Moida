import { HandError, type VerbContext } from '../hands';
import type { DeskClient } from './desk-client';

// 배경 창 모드 (2026-12-20, docs/허브.md 5i). 사람이 그 컴퓨터를 쓰는 중이면 창을 앞으로 가져오지 않고
// 보이는 커서 없이 그 창에만 한다. 마우스 · 키보드로만 되는 동작은 needs_front로 멈추고 Moda가 앞에서 다시 한다 (desktop.do는 스스로 앞으로 가져온다).
// 스크립트마다 처음 한 번 정한다 (도중에 바뀌면 같은 일이 반은 앞에서 반은 뒤에서 돈다).
// OS의 마지막 입력 시각에는 허브가 낸 입력도 들어 있어서, 허브가 마지막으로 손댄 때와 겹치면 사람이 아니라고 본다

export class DeskQuiet {
  /** 이보다 짧게 쉬었으면 사람이 쓰는 중 (초) */
  static readonly IN_USE_S = 60;
  /** OS의 쉰 초는 1초 단위라 허브의 입력과 이만큼 어긋나도 같은 입력으로 본다 (초) */
  private static readonly SLACK_S = 2;
  private decided: { scriptId: string; quiet: boolean } | null = null;
  /** 허브가 마지막으로 마우스 · 키보드를 낸 때 (ms, 없으면 0) */
  private ownAt = 0;

  constructor(
    private readonly desk: DeskClient,
    private readonly now = () => Date.now(),
  ) {}

  /** 이 스크립트를 배경에서 하는가 */
  async on(ctx: VerbContext): Promise<boolean> {
    if (this.decided?.scriptId === ctx.scriptId) return this.decided.quiet;
    const mode = ctx.background ?? 'auto';
    const quiet = mode === 'auto' ? await this.inUse(ctx.signal) : mode === 'on';
    this.decided = { scriptId: ctx.scriptId, quiet };
    return quiet;
  }

  /** 사람이 화면을 써도 된다고 했다: 이 스크립트가 끝날 때까지 앞에서 한다 */
  allow(ctx: VerbContext): void {
    this.decided = { scriptId: ctx.scriptId, quiet: false };
  }

  /** 배경에서는 못 하는 동작 */
  static front(what: string): HandError {
    return new HandError(
      'needs_front',
      `${what}는 창이 앞에 있어야 해요 (배경 창 모드). background=off로 다시 해요`,
    );
  }

  /** 허브가 마우스 · 키보드를 냈다 (앞 창 모드의 쓰기 뒤) */
  touched(): void {
    this.ownAt = this.now();
  }

  /** 사람이 마지막으로 손댄 뒤 지난 초. 허브의 입력이 마지막이면 IN_USE_S, 손가락이 모르면 null */
  async humanIdle(signal?: AbortSignal): Promise<number | null> {
    const out = (await this.desk.call('idle', {}, signal).catch(() => null)) as {
      idle_s?: unknown;
    } | null;
    const idle = out?.idle_s;
    if (typeof idle !== 'number' || !Number.isFinite(idle) || idle < 0) return null;
    const sinceOwn = this.ownAt === 0 ? Number.POSITIVE_INFINITY : (this.now() - this.ownAt) / 1000;
    return Math.abs(idle - sinceOwn) <= DeskQuiet.SLACK_S
      ? Math.max(idle, DeskQuiet.IN_USE_S)
      : Math.floor(idle);
  }

  private async inUse(signal: AbortSignal): Promise<boolean> {
    const idle = await this.humanIdle(signal);
    return idle !== null && idle < DeskQuiet.IN_USE_S;
  }
}
