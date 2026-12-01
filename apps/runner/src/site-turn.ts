import { pause } from './backoff';
import type { BrowserPages, BrowserTab } from './browser-page';
import { BrowserSlot } from './browser-slot';
import type { CdpHold } from './cdp-hold';
import { McpClient } from './mcp-client';
import { RunEvent } from './progress';

/** browser_job_live의 답: 사람이 쥐고 있으면 그 끝 시각 (내가 하기, 2026-12-01) */
export type LiveReply = { holdUntil: number | null };

/**
 * browser_job_live (browser-tabs 0.23 · 0.24): 도는 브라우저 일의 지금 탭 · 사람이 쓰는 중이라 기다리는 사이트 · 끝남 ·
 * 같이 하기로 멈춤 · 붙잡을 수 있는지를 알린다. 대화 옆 칸이 그 일의 탭만 보여 주고 기다림을 띄운다.
 * 모양의 원본은 plugins/browser-tabs/moida-plugin.json의 tools다
 */
export class LiveCalls {
  constructor(private readonly mcp: McpClient) {}

  /** 러너의 기기 토큰으로 (서버의 도구는 그 작업의 임대를 쥔 러너만 받는다) */
  static of(config: { mcpUrl: string; deviceToken: string | null }): LiveCalls {
    return new LiveCalls(new McpClient(config.mcpUrl, config.deviceToken ?? ''));
  }

  async report(
    taskId: string,
    now: {
      tab?: BrowserTab | null;
      waiting?: string | null;
      done?: boolean;
      help?: boolean;
      canHold?: boolean;
    },
  ): Promise<LiveReply> {
    const url = now.tab?.url;
    const body = await this.mcp.call('browser_job_live', {
      task_id: taskId,
      ...(now.tab ? { tab_id: now.tab.id } : {}),
      ...(url && /^https?:\/\//i.test(url) ? { page_url: url.slice(0, 2000) } : {}),
      ...(now.waiting ? { waiting: now.waiting } : {}),
      ...(now.done ? { done: true } : {}),
      ...(now.help ? { help: true } : {}),
      ...(now.canHold ? { can_hold: true } : {}),
    });
    const until = body.flag('held') ? body.optionalText('hold_until') : null;
    const at = until ? Date.parse(until) : Number.NaN;
    return { holdUntil: Number.isFinite(at) ? at : null };
  }
}

// 브라우저 일 하나의 차례와 화면 알리기 (2026-11-30, 사이트 단위 잠금 · 사람 우선. 2026-12-01 둘러보기 · 같이 하기 · 내가 하기).
//   take: 사람이 그 사이트를 쓰는 중(콘솔 화면을 최근에 조작)이면 그동안 기다리며 서버에 알린다 (대화 옆 칸의 "기다리는 중").
//         관리자가 "지금 하게 하기"를 누르면 서버의 human_busy에서 빠져 다음 확인에 이어 간다. 그 뒤 사이트 자리를 잡는다.
//   follow: 이 일의 탭과 주소를 몇 초마다 알린다. 대화 옆 칸이 그 탭만 따라간다. 둘러보기도 (관문이 없어 새로 생긴 탭을 이 일이 잡는다).
//           답의 held(내가 하기)를 관문의 붙잡기(CdpHold)에 옮기고, 바뀌면 진행 기록에 한 줄
//   end: 알리기를 멈추고 끝남(done) 또는 같이 하기로 멈춤(help)을 알린다. 같이 하기면 옆 칸이 결재 기한 동안 남는다
// 알리기가 실패해도 일은 그대로 간다 (화면 보기는 덤이다)
export class SiteTurn {
  /** 사람이 쓰는 중인지 다시 보는 간격 */
  static readonly WAIT_MS = 5_000;
  /** 이 일의 탭을 알리는 간격 */
  static readonly FOLLOW_MS = 3_000;
  /** 사람이 쥔 동안 알리는 간격 (넘겨받기를 빨리 알아채게) */
  static readonly HELD_MS = 1_000;
  /** 관문이 없는 일(둘러보기)이 잡은 탭 → 그 일. 같은 러너의 여러 둘러보기가 서로의 탭을 알리지 않게 */
  private static readonly claimed = new Map<string, string>();

  private unfollow: (() => Promise<void>) | null = null;
  private ended = false;

  constructor(
    private readonly slot: BrowserSlot,
    private readonly calls: LiveCalls | null,
    private readonly taskId: string,
  ) {}

  /** 그 사이트의 자리를 잡는다 (사람이 쓰는 중이면 기다린 뒤). 기다리기 시작하면 진행 기록에 한 줄. 놓는 함수를 돌려준다 */
  async take(
    url: string,
    signal: AbortSignal,
    note: (event: RunEvent) => void = () => {},
  ): Promise<(() => void) | null> {
    const key = BrowserSlot.keyOf(url);
    let waited = false;
    while (this.slot.humanUses(key) && !signal.aborted) {
      if (!waited) note(new RunEvent(RunEvent.READ, `${key}: 브라우저를 쓰는 중이라 기다려요`, 0));
      waited = true;
      await this.tell({ waiting: key });
      await pause(SiteTurn.WAIT_MS, signal);
    }
    if (signal.aborted) return null;
    if (waited) await this.tell({});
    return this.slot.take(signal, key);
  }

  /** 이 일의 탭: 관문이 허락한 탭 중 마지막(가장 나중에 연 것), 관문이 없으면 일이 시작한 뒤 생긴 탭 중 마지막 */
  static mine(
    tabs: readonly BrowserTab[],
    targets: ReadonlySet<string> | null,
    before: ReadonlySet<string>,
  ): BrowserTab | null {
    if (targets) {
      const ids = [...targets];
      for (let i = ids.length - 1; i >= 0; i--) {
        const tab = tabs.find((t) => t.id === ids[i]);
        if (tab) return tab;
      }
      return null;
    }
    return tabs.filter((t) => !before.has(t.id)).at(-1) ?? null;
  }

  /**
   * 관문이 없는 일의 탭: 이 일이 잡은 탭이 남아 있으면 그 탭, 아니면 일이 시작한 뒤 생겼고 다른 일이 잡지 않은 탭 중 마지막을 잡는다.
   * 같은 러너의 둘러보기 여럿이 거의 함께 시작하면 서로 바뀔 수 있다 (화면 보기만의 일이라 받아들인다)
   */
  static claim(
    tabs: readonly BrowserTab[],
    before: ReadonlySet<string>,
    taskId: string,
  ): BrowserTab | null {
    for (const tab of [...SiteTurn.claimed.keys()])
      if (!tabs.some((t) => t.id === tab)) SiteTurn.claimed.delete(tab);
    const held = tabs.find((t) => SiteTurn.claimed.get(t.id) === taskId);
    if (held) return held;
    const free = tabs.filter((t) => !before.has(t.id) && !SiteTurn.claimed.has(t.id)).at(-1);
    if (free) SiteTurn.claimed.set(free.id, taskId);
    return free ?? null;
  }

  /** 이 일의 탭을 따라 알린다. end로 멈춘다. hold가 있으면(관문이 있는 사이트 일) 내가 하기를 받는다 */
  follow(
    pages: BrowserPages,
    targets: ReadonlySet<string> | null,
    before: ReadonlySet<string>,
    hold: CdpHold | null = null,
    note: (event: RunEvent) => void = () => {},
  ): void {
    const stop = new AbortController();
    const loop = async () => {
      while (!stop.signal.aborted) {
        const tabs = await pages.tabs(stop.signal).catch(() => null);
        const tab = !tabs
          ? null
          : targets
            ? SiteTurn.mine(tabs, targets, before)
            : SiteTurn.claim(tabs, before, this.taskId);
        // 바뀌지 않아도 알린다: 서버는 2분 소식이 없으면 그 일을 목록에서 뺀다
        const reply = tab ? await this.tell({ tab, canHold: hold !== null }) : null;
        if (hold && reply && hold.set(reply.holdUntil)) note(SiteTurn.holdLine(hold.held()));
        await pause(hold?.held() ? SiteTurn.HELD_MS : SiteTurn.FOLLOW_MS, stop.signal);
      }
    };
    const running = loop();
    this.unfollow = async () => {
      stop.abort();
      await running;
      hold?.set(null);
    };
  }

  /** 알리기를 멈추고 끝남 · 같이 하기를 알린다 (한 번만). 따라가지 않았어도 끝남은 알린다 */
  async end(how: 'done' | 'help' = 'done'): Promise<void> {
    if (this.ended) return;
    this.ended = true;
    await this.unfollow?.();
    this.unfollow = null;
    for (const [tab, owner] of [...SiteTurn.claimed])
      if (owner === this.taskId) SiteTurn.claimed.delete(tab);
    await this.tell(how === 'help' ? { help: true } : { done: true });
  }

  /** 내가 하기가 바뀐 진행 기록 한 줄 */
  static holdLine(held: boolean): RunEvent {
    return new RunEvent(
      RunEvent.READ,
      held
        ? '사람이 화면을 넘겨받았어요. AI는 기다려요'
        : '사람이 화면을 넘겨줬어요. AI가 화면을 다시 읽고 이어 가요',
      0,
    );
  }

  private async tell(now: Parameters<LiveCalls['report']>[1]): Promise<LiveReply | null> {
    return (await this.calls?.report(this.taskId, now).catch(() => null)) ?? null;
  }
}
