import type { PushCaller } from '@moida/transcript';
import type { AppBridge } from '../app-bridge';
import type { AppCommands } from '../app-commands';
import { HubTalk } from './hub-talk';
import { HubWorks } from './hub-works';
import type { LiveLine } from './live-line';

/** main이 앱의 대화에 닿는 길 */
export interface OpenAsk {
  heard(line: LiveLine): void;
  /** 로그아웃 */
  stop(): void;
  readonly commands: Pick<AppCommands, 'ask' | 'askNew' | 'works' | 'workStop'>;
}

/** 앱에서 Moda에게 맡기기 한 벌 (T7): 대화 하나와 "Moda 일" 목록 */
export function openAsk(mcp: PushCaller, loggedIn: () => boolean, bridge: AppBridge): OpenAsk {
  const talk = new HubTalk(mcp, loggedIn, (view) => bridge.talk(view));
  const works = new HubWorks(mcp, loggedIn, (view) => bridge.works(view));
  return {
    heard: (line) => {
      talk.heard(line);
      works.heard(line);
    },
    stop: () => {
      talk.stop();
      works.clear();
    },
    commands: {
      ask: (text, redirect) => void talk.send(text, redirect),
      askNew: () => talk.reset(),
      works: (open) => works.watch(open),
      workStop: (chatId) => void works.stop(chatId),
    },
  };
}
