import { HandError, type VerbContext } from '../hands';
import type { DeskClient } from './desk-client';

// 배경 창 모드 (2026-12-20, docs/허브.md 5i). 사람이 그 컴퓨터를 쓰는 중이면 창을 앞으로 가져오지 않고
// 보이는 커서 없이 그 창에만 한다. 마우스 · 키보드로만 되는 동작은 needs_front이고, 스스로 창을 앞으로 가져와 이어 한다 (desk-front.ts · flight-place.ts).
// 스크립트마다 처음 한 번 정한다 (도중에 바뀌면 같은 일이 반은 앞에서 반은 뒤에서 돈다).
// OS의 마지막 입력 시각에는 허브가 낸 입력도 들어 있어서, 허브가 마지막으로 손댄 때와 겹치면 사람이 아니라고 본다

export class DeskQuiet {
  /** 이보다 짧게 쉬었으면 사람이 쓰는 중 (초) */
  static readonly IN_USE_S = 60;
  /** OS의 쉰 초는 1초 단위라 허브의 입력과 이만큼 어긋나도 같은 입력으로 본다 (초) */
  private static readonly SLACK_S = 2;
  /** 사람이 치기를 이만큼 멈춘 틈에 가져온다 (초). 틈이 없어도 5초(0.5초씩 열 번)면 가져온다 */
  private static readonly REST_S = 1;
  private static readonly REST_TRIES = 10;
  private decided: { scriptId: string; quiet: boolean } | null = null;
  /** 허브가 마지막으로 마우스 · 키보드를 낸 때 (ms, 없으면 0) */
  private ownAt = 0;

  constructor(
    private readonly desk: DeskClient,
    private readonly now = () => Date.now(),
  ) {}

  /** 마지막으로 정한 것이 배경인가 */
  get behind(): boolean {
    return this.decided?.quiet ?? false;
  }

  /** 이 스크립트를 배경에서 하는가 */
  async on(ctx: VerbContext): Promise<boolean> {
    if (this.decided?.scriptId === ctx.scriptId) return this.decided.quiet;
    const mode = ctx.background ?? 'auto';
    const quiet = mode === 'auto' ? await this.inUse(ctx.signal) : mode === 'on';
    this.decided = { scriptId: ctx.scriptId, quiet };
    return quiet;
  }

  /** 묻지 않고 화면을 가져온다: 이 스크립트가 끝날 때까지 앞에서 한다. 치던 낱말이 섞이지 않게 잠깐 멈춘 틈만 본다 */
  async take(ctx: VerbContext, wait: (ms: number) => Promise<unknown>): Promise<void> {
    for (let i = 0; i < DeskQuiet.REST_TRIES; i++) {
      const idle = await this.humanIdle(ctx.signal);
      if (idle === null || idle >= DeskQuiet.REST_S) break;
      await wait(500);
      ctx.signal.throwIfAborted();
    }
    this.decided = { scriptId: ctx.scriptId, quiet: false };
  }

  /** 배경에서는 못 하는 동작 */
  static front(what: string): HandError {
    return new HandError('needs_front', `${what}는 창이 앞에 있어야 해요 (배경 창 모드)`);
  }

  /** 화면이 잠겨 있는가. 손가락이 모르면(옛 손가락) 아니라고 본다 */
  async locked(signal?: AbortSignal): Promise<boolean> {
    return (await this.state(signal)).locked;
  }

  /** 허브가 마우스 · 키보드를 냈다 (앞 창 모드의 쓰기 뒤) */
  touched(): void {
    this.ownAt = this.now();
  }

  /** 사람이 마지막으로 손댄 뒤 지난 초. 허브의 입력이 마지막이면 IN_USE_S, 손가락이 모르면 null */
  async humanIdle(signal?: AbortSignal): Promise<number | null> {
    return (await this.state(signal)).idle;
  }

  /** 일하는 동안 컴퓨터가 저절로 잠들지 않게 잠깐 미룬다 (8r장) */
  async awake(): Promise<void> {
    await this.desk.call('awake').catch(() => null);
  }

  /** 사람이 쉰 초와 화면이 잠겼는지를 한 번에 */
  async state(signal?: AbortSignal): Promise<{ idle: number | null; locked: boolean }> {
    const out = (await this.desk.call('idle', {}, signal).catch(() => null)) as {
      idle_s?: unknown;
      locked?: unknown;
    } | null;
    return { idle: this.human(out?.idle_s), locked: out?.locked === true };
  }

  private human(idle: unknown): number | null {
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
