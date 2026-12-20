import type { Tool } from '@moida/transcript';
import type { SessionsScreen } from './session-auto';

/** 서버가 보내는 세션 탭의 누름 (sessions.set · sessions.import, L1) */
export interface SessionOrders {
  set(on: boolean, from: 'now' | 'all' | null, tools: readonly Tool[] | null): void;
  importNow(): void;
}

// 앱의 세션 탭을 서버에도 알린다 (L1 2026-12-20, docs/허브.md 5k): 웹의 컴퓨터 칸 세션 탭이 같은 것을 본다.
// protocol.v1의 sessions.state 모양으로 칸을 골라 담는다 (앱 화면에만 쓰는 칸은 싣지 않는다). 최근은 20개까지
// biome-ignore lint/complexity/noStaticOnlyClass: sessions.state 모양 한 곳. HubLink가 보내고 시험이 맞춰 본다
export class SessionState {
  static readonly RECENT_MAX = 20;

  static of(screen: SessionsScreen): Readonly<Record<string, unknown>> {
    const { tools, recent, busy, last, auto } = screen;
    return {
      tools: tools.map((t) => ({
        tool: t.tool,
        label: t.label,
        files: t.files,
        bytes: t.bytes,
        due: t.due,
      })),
      recent: recent.slice(0, SessionState.RECENT_MAX).map((r) => ({
        tool: r.tool,
        name: r.name.slice(0, 200),
        bytes: r.bytes,
        at: r.at,
        sent: r.sent,
      })),
      busy: busy && { done: busy.done, total: busy.total },
      last: last && {
        at: last.at,
        sent: last.sent,
        same: last.same,
        failed: last.failed,
        stopped: last.stopped?.slice(0, 300) ?? null,
      },
      auto: {
        on: auto.on,
        since: auto.since,
        tools: auto.tools,
        nextAt: auto.nextAt,
        cliToo: auto.cliToo,
      },
    };
  }
}
