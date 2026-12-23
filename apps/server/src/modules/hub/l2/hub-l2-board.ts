import { Injectable } from '@nestjs/common';
import { BaseEntity } from '../../platform';
import { HubLinks } from '../link/hub-links';

/** 서버 러너에게 넘길 물음 하나 */
type L2Ask = {
  readonly hubId: string;
  /** 허브가 보낸 l2.ask 봉투의 id (답의 re) */
  readonly re: string;
  readonly ask: string;
  readonly until: number;
  taken: boolean;
};

// 서버의 빠른 모델 (T2 2026-12-18, docs/허브.md 4b장). 자기 빠른 모델(그 컴퓨터의 claude)이 없는 허브가 l2.ask로 물으면
// 여기에 놓고, 서버 러너가 hub_l2_take로 꺼내 Haiku로 풀어 hub_l2_answer로 돌려준다. 답은 l2.answer {re, text | error}로 허브에.
// HubLinks처럼 이 프로세스 메모리에만 둔다: 물음은 지나가는 것이고 남는 것은 스크립트의 l2.turn 기록이다.
// 허브마다 4개 · 1분에 30개까지, 1분 안에 답이 없으면 timeout. 1분 안에 꺼내 간 러너가 없으면 바로 no_server
@Injectable()
export class HubL2Board {
  static readonly ASK_MS = 60_000;
  /** 이 안에 hub_l2_take를 부른 러너가 있으면 서버의 빠른 모델이 있는 것으로 본다 */
  static readonly SERVING_MS = 60_000;
  static readonly PENDING_MAX = 4;
  static readonly PER_MINUTE = 30;
  private readonly asks = new Map<string, L2Ask>();
  private readonly recent = new Map<string, number[]>();
  private readonly wakers = new Set<() => void>();
  private takenAt = 0;

  constructor(private readonly links: HubLinks) {}

  /** 서버 러너가 최근에 물으러 왔는가 */
  serving(now: number): boolean {
    return now - this.takenAt < HubL2Board.SERVING_MS;
  }

  /** 물음을 놓는다. 놓지 못하면 그 까닭으로 바로 답한다 */
  put(hubId: string, re: string, ask: string, now: number): void {
    this.expire(now);
    const reason = this.refuse(hubId, now);
    if (reason) {
      this.reply(hubId, re, { error: reason });
      return;
    }
    const id = BaseEntity.newId();
    this.asks.set(id, { hubId, re, ask, until: now + HubL2Board.ASK_MS, taken: false });
    this.recent.set(hubId, [...(this.recent.get(hubId) ?? []), now]);
    setTimeout(() => this.expire(Date.now()), HubL2Board.ASK_MS + 50).unref?.();
    for (const wake of [...this.wakers]) wake();
  }

  /** 이 컴퓨터는 서버의 빠른 모델을 쓰지 못한다 */
  decline(hubId: string, re: string): void {
    this.reply(hubId, re, { error: 'no_server' });
  }

  /** 꺼내지 않은 물음을 max개까지. 없으면 waitMs까지 기다린다 */
  async take(max: number, waitMs: number, now: number): Promise<{ id: string; ask: string }[]> {
    this.takenAt = now;
    this.expire(now);
    if (!this.hasOpen() && waitMs > 0) await this.sleep(waitMs);
    this.takenAt = Date.now();
    const out: { id: string; ask: string }[] = [];
    for (const [id, a] of this.asks) {
      if (out.length >= max) break;
      if (a.taken) continue;
      a.taken = true;
      out.push({ id, ask: a.ask });
    }
    return out;
  }

  /** 답 하나. 이미 끝난(시간이 지난) 물음이면 false */
  answer(id: string, body: { text: string } | { error: string }): boolean {
    const a = this.asks.get(id);
    if (!a) return false;
    this.asks.delete(id);
    this.reply(a.hubId, a.re, body);
    return true;
  }

  private refuse(hubId: string, now: number): string | null {
    if (!this.serving(now)) return 'no_server';
    const open = [...this.asks.values()].filter((a) => a.hubId === hubId).length;
    if (open >= HubL2Board.PENDING_MAX) return 'busy';
    const minute = (this.recent.get(hubId) ?? []).filter((t) => now - t < 60_000);
    this.recent.set(hubId, minute);
    return minute.length >= HubL2Board.PER_MINUTE ? 'rate' : null;
  }

  private hasOpen(): boolean {
    for (const a of this.asks.values()) if (!a.taken) return true;
    return false;
  }

  private expire(now: number): void {
    for (const [id, a] of this.asks) {
      if (a.until > now) continue;
      this.asks.delete(id);
      this.reply(a.hubId, a.re, { error: 'timeout' });
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      const wake = () => {
        clearTimeout(timer);
        this.wakers.delete(wake);
        resolve();
      };
      const timer = setTimeout(wake, ms);
      this.wakers.add(wake);
    });
  }

  private reply(hubId: string, re: string, body: { text: string } | { error: string }): void {
    this.links.send(hubId, 'l2.answer', { re, ...body });
  }
}
