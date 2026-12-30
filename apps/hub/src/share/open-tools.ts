import type { AppCommands } from '../app-commands';
import type { AppModa } from '../app-moda';
import type { Buddy } from '../buddy/buddy';
import type { DirectReport } from '../direct/direct-report';
import { openDirect } from '../direct/open-direct';
import { type HandoffNeeds, openHandoff } from '../handoff/open-handoff';
import { type OpenOverlap, type OverlapNeeds, openOverlap } from '../overlap/open-overlap';
import { ForkFiles } from '../sessions/fork-files';
import type { SessionSkip } from '../sessions/session-skip';
import { MaskSwitch } from './mask-switch';
import { openShare } from './open-share';
import { ToolMcp } from './tool-mcp';

export interface ToolsNeeds extends Omit<HandoffNeeds, 'skips'> {
  /** 모으지 않을 폴더 */
  readonly skip: SessionSkip;
  readonly push: () => Promise<void>;
  readonly buddy: () => Buddy;
  readonly workspaces: OverlapNeeds['workspaces'];
}

/** 사람이 쓰던 Claude Code · Codex에 넣는 것 한 벌: 지난 세션 붙이기(F1~F3) · Moda에게 맡기기(A2) · 비밀값 가리기 · 직접 연 세션 보기(5p-3). 스위치는 따로다 */
export interface OpenTools {
  attach(site: string, device: string): void;
  halt(): void;
  forget(): void;
  readonly commands: Pick<
    AppCommands,
    'share' | 'shareMark' | 'handoff' | 'mask' | 'direct' | 'overlapOk'
  >;
  /** 화면이 준비된 뒤: 로그인과 상관없는 비밀값 가리기 · 직접 연 세션 보기를 켜고 지금 모습을 보낸다 */
  open(): void;
  /** 직접 연 세션을 서버에 알리는 것 (5p-4) */
  readonly direct: DirectReport;
  /** 같은 파일을 고치는 세션 알려 주기 (5p-6) */
  readonly overlap: OpenOverlap;
}

/** 앞의 둘은 앱 안의 러너가 일하므로 러너가 없는 빌드에서는 아무것도 하지 않는다 (화면에도 없다) */
export function openTools(
  hubHome: string,
  moda: Pick<AppModa, 'files' | 'context' | 'useNotes' | 'useForks'>,
  needs: ToolsNeeds,
): OpenTools {
  // 두 스위치가 도구의 설정 파일을 함께 고치지 않게 명령을 차례로 돌린다
  const skips = (cwd: string | null) => needs.skip.covers(cwd);
  const forks = new ForkFiles(needs.skip);
  moda.useForks((session, tool) => forks.find(session, tool));
  const run = ToolMcp.inTurn(ToolMcp.cli());
  const share = moda.files
    ? openShare(
        hubHome,
        needs.push,
        skips,
        (ask) => moda.context(ask),
        (view) => needs.bridge().share(view),
        run,
      )
    : null;
  const handoff = moda.files ? openHandoff(hubHome, { ...needs, skips }, run) : null;
  const mask = new MaskSwitch(hubHome, (view) => needs.bridge().tell('mask', view));
  const direct = openDirect(hubHome, needs.bridge, needs.buddy, needs.skip, (changed) =>
    openOverlap(hubHome, needs, changed, (dir) => moda.useNotes(dir)),
  );
  return {
    direct: direct.report,
    overlap: direct.overlap,
    open: () => {
      mask.open();
      direct.open();
    },
    attach: (site, device) => {
      share?.attach(site, device);
      handoff?.attach(site, device);
    },
    halt: () => {
      share?.halt();
      handoff?.halt();
      direct.halt();
    },
    forget: () => {
      share?.forget();
      handoff?.forget();
      direct.overlap.forget();
    },
    commands: {
      share: (tools) => void share?.set(tools),
      shareMark: (at) => void share?.mark(at),
      handoff: (tools) => void handoff?.set(tools),
      mask: (on) => mask.set(on),
      direct: (on) => direct.set(on),
      overlapOk: (id) => direct.overlap.desk.ok(id),
    },
  };
}
