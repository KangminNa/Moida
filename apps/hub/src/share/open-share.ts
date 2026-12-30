import { join } from 'node:path';
import { RepoOf } from '@moida/transcript';
import { HubLogin, MEMORY_PROFILE } from '../hub-login';
import { HubMcp } from '../sessions/hub-mcp';
import { ContextMaker, type ContextParts } from './context-maker';
import { HookFiles } from './hook-files';
import { PastDesk } from './past-desk';
import { RuleLines } from './rule-lines';
import { SessionShare, type ShareView } from './session-share';
import { ShareBook } from './share-book';
import { ShareWindow } from './share-window';
import { ToolHook } from './tool-hook';
import { type CliRun, ToolMcp } from './tool-mcp';
import { toolUsed } from './tool-used';

/** 지난 세션 붙이기의 조립. 붙이기(F1): 훅 → 창구 → 첫 질문 보기 → 러너 · 찾기(F2): MCP 스크립트 → 창구 → 서버의 읽기 도구 */
export function openShare(
  hubHome: string,
  push: () => Promise<void>,
  skips: ContextParts['skips'],
  runner: ContextParts['runner'],
  changed: (view: ShareView) => void,
  run?: CliRun,
): SessionShare {
  const script = (name: string) => join(__dirname, '../../hooks', `${name}.mjs`);
  const filesOf = (name: string) =>
    new HookFiles(hubHome, script(name), undefined, undefined, undefined, name);
  const hook = filesOf(ToolHook.NAME);
  const past = filesOf(ToolMcp.NAME);
  const login = new HubLogin(join(hubHome, 'share.json'), undefined, undefined, MEMORY_PROFILE);
  const mcps = SessionShare.TOOLS.map((tool) => new ToolMcp(tool, past.bin, run));
  const server = new HubMcp(
    () => login.read()?.site ?? null,
    () => share.token(),
  );
  const desk = new PastDesk({
    on: (tool) => share.has(tool),
    push,
    skips,
    server: (tool, args) => server.call(tool, args),
  });
  const maker = new ContextMaker({
    on: (tool) => share.has(tool),
    push,
    skips,
    token: () => share.token(),
    runner,
    rules: (cwd) => RuleLines.ask(server, RepoOf.folder(cwd), cwd),
    done: (last) => share.note(last),
    past: (tool) => mcps.some((m) => m.tool === tool && m.has()),
  });
  const share: SessionShare = new SessionShare(join(hubHome, 'hub-share.json'), {
    login,
    hooks: SessionShare.TOOLS.map((tool) => new ToolHook(tool, hook.bin)),
    mcps,
    used: toolUsed,
    files: [hook, past],
    window: new ShareWindow(
      join(hubHome, 'share-window.json'),
      (ask) => maker.make(ask),
      (call) => desk.call(call),
    ),
    book: new ShareBook(join(hubHome, 'share-log.json'), server),
    changed,
  });
  return share;
}
