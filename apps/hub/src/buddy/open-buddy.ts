import { join } from 'node:path';
import type { PushCaller } from '@moida/transcript';
import type { AppBridge } from '../app-bridge';
import type { AppCommands } from '../app-commands';
import type { RunView } from '../run-board';
import type { AfterView } from '../teach/teach-after';
import type { TeachView } from '../teach/teach-view';
import { webLink } from '../web-link';
import { Buddy, type BuddyView, type ChatStanding } from './buddy';
import { type BuddyChoice, BuddyPrefs } from './buddy-prefs';

/** main이 O.D에 닿는 길 */
export interface OpenBuddy {
  readonly buddy: Buddy;
  /** 지금 도는 스크립트: 앱 화면과 O.D에 함께 */
  ran(run: RunView | null): void;
  /** 사람이 보여 주는 동안 (8r-2장)은 설정과 상관없이 떠서 보고 있다고 알린다. null이면 끝났다 */
  teaches(now: TeachView['now'], after: AfterView): void;
  readonly commands: Pick<AppCommands, 'buddyHide' | 'buddyPrefs' | 'web'>;
}

/** 웹에서 볼 주소를 만들 때 쓰는 것 (5f) */
export interface WebNeeds {
  readonly server: () => string | null;
  readonly hubId: () => string | null;
}

const TEACHING = {
  wait: 'Moda의 화면 일이 끝나기를 기다려요',
  find: '보여 줄 화면을 기다려요',
  watch: '보고 있어요. 평소처럼 해 보세요',
} as const;

/** 따라다니는 O.D 한 벌 (V2): 설정 파일 · 서버의 상태판 · 앱 화면을 잇는다. 그 세션을 웹에서 여는 것도 (5f) */
export function openBuddy(
  home: string,
  mcp: PushCaller,
  bridge: AppBridge,
  site: WebNeeds,
): OpenBuddy {
  const prefs = new BuddyPrefs(join(home, 'hub-buddy.json'));
  let lesson: BuddyView | null = null;
  let after: AfterView | null = null;
  /** 보여 주는 중 → Moda가 쉬는 동안의 이어서 하기 · 배운 것 → 여느 모습 */
  const pick = (view: BuddyView): BuddyView =>
    lesson ?? (buddy.working ? view : (after && besides(after)) || view);
  const buddy: Buddy = new Buddy({
    show: (view) => bridge.buddy(pick(view)),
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
    teaches: (now, next) => {
      const was = after;
      after = next.now || next.learned || next.note ? next : null;
      if (!now && !lesson && !after && !was) return;
      lesson = now && {
        ...{ mood: 'work', title: now.name || '보여 주는 중', doing: TEACHING[now.state] },
        ...{ thought: now.hint, more: 0, moda: 0, outside: true, chatId: null },
      };
      bridge.buddy(pick(buddy.view()));
    },
    commands: {
      web: (chatId) => {
        buddy.opened(chatId);
        const url = webLink(site.server(), site.hubId(), chatId);
        if (url) bridge.webAt(url);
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

/** 이어서 하시는 것을 보는 중 · 방금 배운 것 (8r-3장). 단추는 after를 보고 buddy.js가 고른다 */
function besides({ now, learned, note }: AfterView): BuddyView | null {
  const rest = { thought: '', more: 0, moda: 0, outside: true, chatId: null };
  if (learned)
    return { ...rest, mood: 'done', title: '배웠어요', doing: learned.say, after: 'learned' };
  if (note) return { ...rest, mood: 'done', title: '', doing: note, after: 'note' };
  if (!now) return null;
  const { name: title, stuck } = now;
  if (stuck === null)
    return {
      ...rest,
      mood: 'idle',
      title,
      doing: '고치실 것이 있으면 보고 배울게요',
      after: 'look',
    };
  const doing = '막혔어요. 이어서 해 주시면 배울게요';
  return { ...rest, mood: 'wait', title, doing, thought: stuck, after: 'stuck' };
}

async function standing(mcp: PushCaller, chatId: string): Promise<ChatStanding | null> {
  const reply = await mcp.call('agent_updates', { chat_id: chatId, wait_seconds: 0 });
  if ('refused' in reply) return null;
  const board = Array.isArray(reply.value.board) ? reply.value.board : [];
  const row = board.find((b) => b?.chat_id === chatId);
  if (typeof row?.state !== 'string') return null;
  return { state: row.state, ask: typeof row.ask === 'string' ? row.ask : null };
}
