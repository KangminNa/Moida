import { join } from 'node:path';
import type { AppBridge } from '../app-bridge';
import type { Buddy } from '../buddy/buddy';
import { SetupCli } from '../setup/setup-cli';
import { HookFiles } from '../share/hook-files';
import { ToolHook } from '../share/tool-hook';
import { type DirectItem, DirectSessions } from './direct-sessions';
import { DirectSwitch, type DirectSwitchView } from './direct-switch';
import { DirectWindow } from './direct-window';

/** 앱 화면의 "직접 연 세션" (core → 앱 direct) */
export interface DirectView extends DirectSwitchView {
  readonly items: readonly DirectItem[];
}

export interface OpenDirect {
  open(): void;
  halt(): void;
  set(on: boolean): void;
}

const NAME = 'moida-state';

/** 사람이 직접 연 세션 보기의 조립 (5p-3): 도구의 훅 → 창구 → 상태 → O.D와 앱 화면 */
export function openDirect(
  hubHome: string,
  bridge: () => AppBridge,
  buddy: () => Buddy,
): OpenDirect {
  const show = () =>
    bridge().tell('direct', { ...power.view(), items: power.view().on ? sessions.items() : [] });
  const sessions = new DirectSessions({
    changed: show,
    figure: (key, figure) => buddy().direct(key, figure),
  });
  const files = new HookFiles(
    hubHome,
    join(__dirname, '../../hooks', `${NAME}.mjs`),
    undefined,
    undefined,
    undefined,
    NAME,
  );
  const cli = new SetupCli('claude', () => {});
  const power: DirectSwitch = new DirectSwitch({
    hook: (tool, kind) => new ToolHook(tool, files.bin, undefined, undefined, undefined, kind),
    files,
    window: new DirectWindow(join(hubHome, 'direct-window.json'), (e) => sessions.heard(e)),
    claudeVersion: async () => {
      await cli.look();
      return cli.view().version;
    },
    changed: show,
  });
  return {
    open: () => void power.open(),
    halt: () => power.halt(),
    set: (on) => {
      if (!on) sessions.clear();
      void power.set(on);
    },
  };
}
