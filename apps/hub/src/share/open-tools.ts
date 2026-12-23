import type { AppCommands } from '../app-commands';
import type { AppModa } from '../app-moda';
import { type HandoffNeeds, openHandoff } from '../handoff/open-handoff';
import { openShare } from './open-share';
import { ToolMcp } from './tool-mcp';

export interface ToolsNeeds extends HandoffNeeds {
  readonly push: () => Promise<void>;
}

/** 사람이 쓰던 Claude Code · Codex에 넣는 것 한 벌: 지난 세션 붙이기(F1~F3)와 Moda에게 맡기기(A2). 스위치는 따로다 */
export interface OpenTools {
  attach(site: string, device: string): void;
  halt(): void;
  forget(): void;
  readonly commands: Pick<AppCommands, 'share' | 'shareMark' | 'handoff'>;
}

/** 둘 다 앱 안의 러너가 일하므로 러너가 없는 빌드에서는 아무것도 하지 않는다 (화면에도 없다) */
export function openTools(
  hubHome: string,
  moda: Pick<AppModa, 'files' | 'context'>,
  needs: ToolsNeeds,
): OpenTools {
  // 두 스위치가 도구의 설정 파일을 함께 고치지 않게 명령을 차례로 돌린다
  const run = ToolMcp.inTurn(ToolMcp.cli());
  const share = moda.files
    ? openShare(
        hubHome,
        needs.push,
        needs.skips,
        (ask) => moda.context(ask),
        (view) => needs.bridge().share(view),
        run,
      )
    : null;
  const handoff = moda.files ? openHandoff(hubHome, needs, run) : null;
  return {
    attach: (site, device) => {
      share?.attach(site, device);
      handoff?.attach(site, device);
    },
    halt: () => {
      share?.halt();
      handoff?.halt();
    },
    forget: () => {
      share?.forget();
      handoff?.forget();
    },
    commands: {
      share: (tools) => void share?.set(tools),
      shareMark: (at) => void share?.mark(at),
      handoff: (tools) => void handoff?.set(tools),
    },
  };
}
