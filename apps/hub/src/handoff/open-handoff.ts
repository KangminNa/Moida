import { join } from 'node:path';
import type { PushCaller, Tool } from '@moida/transcript';
import type { AppBridge } from '../app-bridge';
import type { HubStatus } from '../hub-status';
import { HookFiles } from '../share/hook-files';
import { LocalWindow } from '../share/local-window';
import { ShareWindow } from '../share/share-window';
import { ToolHook } from '../share/tool-hook';
import { type CliRun, ToolMcp } from '../share/tool-mcp';
import { Git } from '../workspace/git';
import { Handoff } from './handoff';
import { HandoffBook } from './handoff-book';
import { HandoffConsent } from './handoff-consent';
import { HandoffDesk } from './handoff-desk';
import { HandoffPlace } from './handoff-place';

export interface HandoffNeeds {
  /** 모으지 않을 폴더인가 (O5a) */
  readonly skips: (cwd: string | null) => boolean;
  readonly bridge: () => AppBridge;
  /** 앱의 기기 토큰으로 부르는 서버의 도구 */
  readonly mcp: PushCaller;
  readonly site: () => string | null;
  readonly status: () => HubStatus | null;
  /** 이 컴퓨터에서 Moda가 일하는 중인가 */
  readonly working: () => boolean;
}

const MCP = 'moida-moda';
const DONE = 'moida-done';

/** 쓰던 도구에서 Moda에게 맡기기의 조립 (A2): MCP 스크립트 → 창구 → 확인 창 → 서버의 ask_agent */
export function openHandoff(hubHome: string, needs: HandoffNeeds, run?: CliRun): Handoff {
  const tools: readonly Tool[] = ['claude_code', 'codex'];
  const filesOf = (name: string) =>
    new HookFiles(
      hubHome,
      join(__dirname, '../../hooks', `${name}.mjs`),
      undefined,
      undefined,
      undefined,
      name,
    );
  const [mcp, done] = [filesOf(MCP), filesOf(DONE)];
  const book = new HandoffBook(join(hubHome, 'hub-handoffs.json'));
  const consent = new HandoffConsent({
    ask: (q, ms) => needs.bridge().askHandoff(q, ms),
    busy: needs.working,
  });
  const desk = new HandoffDesk({
    on: (tool) => handoff.has(tool),
    skips: needs.skips,
    live: () => {
      const now = needs.status();
      return { connected: now?.connected === true, paused: now?.paused === true };
    },
    place: new HandoffPlace(new Git(hubHome), () => needs.status()?.grants ?? []),
    consent,
    server: (tool, args) => needs.mcp.call(tool, args),
    book,
    link: (id) => `${(needs.site() ?? '').replace(/\/+$/, '')}/admin?open=${id}`,
  });
  const status = { name: DONE, status: 'Moda의 소식을 보는 중' };
  const handoff: Handoff = new Handoff(join(hubHome, 'hub-handoff.json'), {
    mcps: tools.map((t) => new ToolMcp(t, mcp.bin, run, undefined, undefined, undefined, MCP)),
    hooks: tools.map((t) => new ToolHook(t, done.bin, undefined, undefined, undefined, status)),
    files: [mcp, done],
    window: new LocalWindow(
      join(hubHome, 'moda-window.json'),
      new Map([
        [
          '/moda',
          async (body: string) => {
            const call = ShareWindow.callOf(body);
            return call && desk.call(call);
          },
        ],
        [
          '/done',
          async (body: string) => {
            // 훅은 이름 · 인자 없이 도구와 폴더만 보낸다
            const call = ShareWindow.fromOf(body);
            return call && { text: await desk.news(call.tool, call.cwd).catch(() => '') };
          },
        ],
      ]),
    ),
    book,
    consent,
    desk,
    changed: (view) => needs.bridge().tell('handoff', view),
  });
  return handoff;
}
