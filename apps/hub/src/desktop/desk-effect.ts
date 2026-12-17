import { HandError } from '../hands';
import type { DeskClient } from './desk-client';
import type { DeskTarget } from './desk-target';
import type { DeskWindow } from './desk-watch';

// 손댄 뒤 화면이 바뀌었는가 (H4d, docs/허브.md 8j장). 손대기 직전의 모습(그 앱의 창들 · 지금 창의 나무)을 적어 두고,
// 손댄 뒤 120ms에 다시 읽어 견준다. 그대로면 300ms 더 기다려 한 번 더 본다 (느린 앱).
// changed: false면 눌렀는데 아무 일도 없었다는 뜻이다: Moda가 같은 것을 되풀이하지 않고 다른 길을 찾는다.
// 다시 읽지 못하면 changed를 싣지 않는다 (손댄 것은 됐다). 창이 닫혔으면 바뀐 것이다

const WAITS = [120, 300];

export class DeskEffect {
  private before: string | null = null;

  constructor(
    private readonly desk: DeskClient,
    private readonly target: DeskTarget,
    private readonly wait: (ms: number) => Promise<unknown>,
  ) {}

  /** 손대기 직전의 모습을 적는다. fresh면 나무를 새로 읽는다 (대상 없이 치는 글 · 키) */
  async mark(w: DeskWindow, signal: AbortSignal, fresh: boolean): Promise<void> {
    this.before = await this.look(w, signal, fresh).catch(() => null);
  }

  /** 손댄 뒤: 바뀌었는가. 모르면 빈 것 */
  async changed(w: DeskWindow, signal: AbortSignal): Promise<{ changed?: boolean }> {
    const before = this.before;
    this.before = null;
    if (before === null) return {};
    for (const ms of WAITS) {
      await this.wait(ms);
      try {
        if ((await this.look(w, signal, true)) !== before) return { changed: true };
      } catch (error) {
        if (signal.aborted) throw error;
        return error instanceof HandError && error.code === 'stale_target' ? { changed: true } : {};
      }
    }
    return { changed: false };
  }

  /** set 뒤에 손가락이 다시 읽은 값이 넣은 글과 다르면 그렇다고 알린다 (앱이 고쳐 썼거나 받지 않았다) */
  static settled(set: unknown, text: string): { applied?: false; now?: string } {
    const now = (set as { value?: unknown } | null)?.value;
    if (typeof now !== 'string' || now.trim() === text.trim()) return {};
    return { applied: false, now: now.slice(0, 200) };
  }

  private async look(w: DeskWindow, signal: AbortSignal, fresh: boolean): Promise<string> {
    if (fresh) await this.target.read(w, signal);
    const list = (await this.desk.call('windows', { app: w.app }, signal)) as {
      windows?: DeskWindow[];
    };
    const windows = (list.windows ?? []).map((x) => `${x.window} ${x.title}`).join('|');
    return `${windows}\n${this.target.tree.sign()}`;
  }
}
