import { join } from 'node:path';
import { type PushCaller, type PushedFiles, RepoOf, SessionFiles } from '@moida/transcript';
import type { AppCommands } from '../app-commands';
import { SessionAuto, type SessionsScreen } from './session-auto';
import { SessionImport } from './session-import';
import { SessionSkip, type SkipView } from './session-skip';

export interface SessionsParts {
  /** 보낸 자리 기억. 로그인 전이면 null */
  readonly pushed: () => PushedFiles | null;
  readonly mcp: PushCaller;
  readonly show: (screen: SessionsScreen) => void;
  readonly showSkip: (view: SkipView) => void;
}

/** 앱 세션 탭의 조립: 가져오기(T6) · 저절로 모으기(B1, 설정은 이 컴퓨터에 하나) · 모으지 않을 폴더(O5a) */
export function openSessions(hubHome: string, parts: SessionsParts) {
  const files = new SessionFiles();
  const skip = new SessionSkip(join(hubHome, 'hub-sessions-skip.json'));
  const screen = (): SessionsScreen => ({ ...sessions.view(), auto: auto.view() });
  const sessions = new SessionImport(
    files,
    parts.pushed,
    parts.mcp,
    (view) => parts.show({ ...view, auto: auto.view() }),
    (file) => skip.skips(file),
    (file) => RepoOf.folder(skip.cwdOf(file)),
  );
  const auto = new SessionAuto(
    join(hubHome, 'hub-sessions-auto.json'),
    sessions,
    () => parts.pushed() !== null,
    () => parts.show(screen()),
    join(hubHome, 'sessions-pushed.json'),
  );
  const importNow = () => void sessions.run().catch(() => sessions.scan());
  const commands: Pick<
    AppCommands,
    'sessionsScan' | 'sessionsImport' | 'sessionsAuto' | 'skipLook' | 'skipFolder'
  > = {
    sessionsScan: () => void sessions.scan(),
    sessionsImport: importNow,
    sessionsAuto: (on, from, tools) => auto.set(on, from, tools),
    skipLook: () => {
      skip.look(files.find());
      parts.showSkip(skip.view());
    },
    skipFolder: (path, on) => {
      skip.set(path, on);
      parts.showSkip(skip.view());
      sessions.scan();
    },
  };
  return { sessions, auto, skip, screen, commands };
}
