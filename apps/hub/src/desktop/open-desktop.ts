import type { AppBridge } from '../app-bridge';
import { type OpenPage, openPage } from '../page/open-page';
import { askSave } from '../site/ask-save';
import { MarkLinger } from './desk-aim';
import type { DeskClient } from './desk-client';
import { ClaudeEyes, type Eyes } from './desk-eyes';
import { DesktopHand } from './desktop-hand';

export interface OpenDesktop {
  /** 화면의 흐름을 보고 다루는 모델 (V1) */
  readonly eyes: Eyes;
  /** 손가락이 없는 컴퓨터(Linux)에는 없다 */
  readonly hand: DesktopHand | null;
  /** Chrome 직접 연결 (8n장) */
  readonly page: OpenPage | null;
}

/** 데스크톱 손 한 벌. bridge는 나중에 만들어지고 표시는 일할 때만 오니 늦게 묶는다 */
export function openDesktop(
  hubHome: string,
  desk: DeskClient | null,
  /** 이 컴퓨터의 claude: 있을 때만 화면을 본다. 빠른 모델이 두 번 막히면 sonnet */
  claude: {
    readonly model: string;
    readonly here: () => boolean;
    readonly env: () => NodeJS.ProcessEnv;
  },
  bridge: () => AppBridge,
  server: () => string | null,
): OpenDesktop {
  const eyes = new ClaudeEyes([claude.model, 'sonnet'], claude.here, 'claude', claude.env);
  const marks = new MarkLinger((m) => bridge().mark(m));
  const hand = desk ? new DesktopHand(desk, undefined, (m) => marks.mark(m), eyes, server) : null;
  const page = openPage(
    hubHome,
    claude.model,
    desk,
    hand,
    claude.env,
    (view) => bridge().tell('page', view),
    (card) => askSave(bridge(), card),
  );
  return { eyes, hand, page };
}
