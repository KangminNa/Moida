import { join } from 'node:path';
import type { PushCaller } from '@moida/transcript';
import type { AppBridge } from '../app-bridge';
import type { AppCommands } from '../app-commands';
import { ConsoleEntry } from '../console-entry';
import type { RunView } from '../run-board';
import { Buddy, type ChatStanding } from './buddy';
import { type BuddyChoice, BuddyPrefs } from './buddy-prefs';

/** main이 O.D에 닿는 길 */
export interface OpenBuddy {
  readonly buddy: Buddy;
  /** 지금 도는 스크립트: 앱 화면과 O.D에 함께 */
  ran(run: RunView | null): void;
  readonly commands: Pick<AppCommands, 'buddyHide' | 'buddyPrefs' | 'console'>;
}

/** 웹 콘솔을 로그인한 채로 열 때 쓰는 것 (5f) */
export interface ConsoleNeeds {
  readonly server: () => string | null;
  readonly token: () => Promise<string>;
  readonly hubId: () => string | null;
}

/** 따라다니는 O.D 한 벌 (V2): 설정 파일 · 서버의 상태판 · 앱 화면을 잇는다. 그 세션을 콘솔에서 여는 것도 (5f) */
export function openBuddy(
  home: string,
  mcp: PushCaller,
  bridge: AppBridge,
  site: ConsoleNeeds,
): OpenBuddy {
  const entry = new ConsoleEntry(site.server, site.token, site.hubId);
  const prefs = new BuddyPrefs(join(home, 'hub-buddy.json'));
  const buddy = new Buddy({
    show: (view) => bridge.buddy(view),
    board: (chatId) => standing(mcp, chatId),
    ready: () => site.server() !== null,
  });
  const apply = (choice: BuddyChoice) => {
    buddy.set(choice);
    bridge.buddyPrefs(choice);
  };
  apply(prefs.read());
  return {
    buddy,
    ran: (run) => {
      bridge.run(run);
      buddy.ran(run);
    },
    commands: {
      console: (chatId) => {
        buddy.opened(chatId);
        void entry.url(chatId).then((url) => {
          if (url) bridge.consoleAt(url);
        });
      },
      buddyHide: () => buddy.hide(),
      buddyPrefs: (part) => {
        const choice = { ...prefs.read(), ...part };
        prefs.write(choice);
        apply(choice);
      },
    },
  };
}

async function standing(mcp: PushCaller, chatId: string): Promise<ChatStanding | null> {
  const reply = await mcp.call('agent_updates', { chat_id: chatId, wait_seconds: 0 });
  if ('refused' in reply) return null;
  const board = Array.isArray(reply.value.board) ? reply.value.board : [];
  const row = board.find((b) => b?.chat_id === chatId);
  if (typeof row?.state !== 'string') return null;
  return { state: row.state, ask: typeof row.ask === 'string' ? row.ask : null };
}
