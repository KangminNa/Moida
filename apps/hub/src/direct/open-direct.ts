import { join } from 'node:path';
import type { AppBridge } from '../app-bridge';
import type { Buddy } from '../buddy/buddy';
import type { OpenOverlap } from '../overlap/open-overlap';
import type { SessionSkip } from '../sessions/session-skip';
import { SetupCli } from '../setup/setup-cli';
import { HookFiles } from '../share/hook-files';
import { ToolHook } from '../share/tool-hook';
import { DirectReport } from './direct-report';
import { type DirectItem, DirectSessions } from './direct-sessions';
import { DirectSwitch, type DirectSwitchView, OVERLAP, STATE } from './direct-switch';
import { DirectWindow } from './direct-window';

/** 앱 화면의 "직접 연 세션" (core → 앱 direct) */
export interface DirectView extends DirectSwitchView {
  readonly items: readonly DirectItem[];
}

export interface OpenDirect {
  open(): void;
  halt(): void;
  set(on: boolean): void;
  /** 서버에 알리는 것 (5p-4). HubLink가 붙을 때 부른다 */
  readonly report: DirectReport;
  /** 같은 파일을 고치는 세션 알려 주기 (5p-6) */
  readonly overlap: OpenOverlap;
}

/** 사람이 직접 연 세션 보기의 조립 (5p-3): 도구의 훅 → 창구 → 상태 → O.D와 앱 화면, 그리고 서버(5p-4) */
export function openDirect(
  hubHome: string,
  bridge: () => AppBridge,
  buddy: () => Buddy,
  skip: Pick<SessionSkip, 'covers' | 'onChange'>,
  overlapped: (changed: () => void) => OpenOverlap,
): OpenDirect {
  const report = new DirectReport();
  const skips = (cwd: string | null) => skip.covers(cwd);
  const editsOf = (key: string) => overlap.book.of(key, skips);
  const tell = () =>
    report.put(power.view().on ? sessions.shared(skips, editsOf) : [], overlap.works(skips));
  const overlap = overlapped(tell);
  const show = () => {
    bridge().tell('direct', { ...power.view(), items: power.view().on ? sessions.items() : [] });
    tell();
  };
  skip.onChange(tell);
  const sessions = new DirectSessions({
    changed: show,
    figure: (key, figure) => buddy().direct(key, figure),
  });
  const filesOf = (name: string) => {
    const script = join(__dirname, '../../hooks', `${name}.mjs`);
    return new HookFiles(hubHome, script, undefined, undefined, undefined, name);
  };
  const all = new Map([STATE, OVERLAP].map((name) => [name, filesOf(name)]));
  const cli = new SetupCli('claude', () => {});
  const power: DirectSwitch = new DirectSwitch({
    hook: (tool, kind) =>
      new ToolHook(tool, all.get(kind.name)?.bin ?? '', undefined, undefined, undefined, kind),
    files: {
      write: () => {
        for (const f of all.values()) f.write();
      },
      remove: () => {
        for (const f of all.values()) f.remove();
      },
    },
    window: new DirectWindow(
      join(hubHome, 'direct-window.json'),
      (e) => {
        sessions.heard(e);
        if (e.event === 'SessionEnd') overlap.book.drop(DirectSessions.key(e));
        else if (e.files?.length) void overlap.book.add(DirectSessions.key(e), e.files);
      },
      (session, agent) => overlap.desk.note(session, agent),
    ),
    claudeVersion: async () => {
      await cli.look();
      return cli.view().version;
    },
    changed: show,
  });
  return {
    report,
    overlap,
    open: () => void power.open(),
    halt: () => power.halt(),
    set: (on) => {
      if (!on) {
        for (const { key } of sessions.items()) overlap.book.drop(key);
        sessions.clear();
      }
      void power.set(on);
    },
  };
}
