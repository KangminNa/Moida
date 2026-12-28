import type { PushCaller } from '@moida/transcript';
import type { AppBridge } from '../app-bridge';
import type { AppCommands } from '../app-commands';
import type { Workspaces } from '../workspace/workspaces';
import { HubTalk } from './hub-talk';
import { HubTodos } from './hub-todos';
import { HubWorks } from './hub-works';
import type { LiveLine } from './live-line';
import { RecentAsks } from './recent-asks';

/** main이 앱의 대화에 닿는 길 */
export interface OpenAsk {
  heard(line: LiveLine): void;
  /** 로그아웃 */
  stop(): void;
  readonly commands: Pick<AppCommands, 'ask' | 'askNew' | 'works' | 'workStop' | 'todo'>;
}

/** 앱에서 Moda에게 맡기기 한 벌 (T7): 대화 하나와 "Moda 일" 목록 · 할 일 카드 */
export function openAsk(
  hubHome: string,
  mcp: PushCaller,
  loggedIn: () => boolean,
  bridge: AppBridge,
  workspaces: Pick<Workspaces, 'canCopy'>,
): OpenAsk {
  const talk = new HubTalk(mcp, loggedIn, (view) => bridge.talk(view));
  const recent = new RecentAsks(hubHome, (view) => bridge.tell('asks', view));
  const works = new HubWorks(mcp, loggedIn, (view) => bridge.tell('works', view));
  const todos = new HubTodos(
    mcp,
    loggedIn,
    (folder) => workspaces.canCopy(folder),
    (view) => bridge.tell('todos', view),
  );
  return {
    heard: (line) => {
      talk.heard(line);
      works.heard(line);
    },
    stop: () => {
      talk.stop();
      recent.clear();
      works.clear();
      todos.clear();
    },
    commands: {
      ask: (text, redirect) =>
        void talk.send(text, redirect).then(() => {
          if (talk.view().error === null) recent.add(text);
        }),
      askNew: () => talk.reset(),
      works: (open) => {
        works.watch(open);
        todos.watch(open);
      },
      workStop: (chatId) => void works.stop(chatId),
      todo: (press) => void todos.press(press),
    },
  };
}
