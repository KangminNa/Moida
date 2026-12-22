import { join } from 'node:path';
import { HubLogin, MEMORY_PROFILE } from '../hub-login';
import { ContextMaker, type ContextParts } from './context-maker';
import { HookFiles } from './hook-files';
import { SessionShare, type ShareView } from './session-share';
import { ShareWindow } from './share-window';
import { ToolHook } from './tool-hook';

/** 지난 세션 붙이기의 조립 (F1): 훅 → 창구 → 첫 질문 보기 → 러너 */
export function openShare(
  hubHome: string,
  push: () => Promise<void>,
  runner: ContextParts['runner'],
  changed: (view: ShareView) => void,
): SessionShare {
  const files = new HookFiles(hubHome, join(__dirname, '../../hooks/moida-context.mjs'));
  const maker = new ContextMaker({
    on: (tool) => share.has(tool),
    push,
    token: () => share.token(),
    runner,
    done: (last) => share.note(last),
  });
  const share: SessionShare = new SessionShare(join(hubHome, 'hub-share.json'), {
    login: new HubLogin(join(hubHome, 'share.json'), undefined, undefined, MEMORY_PROFILE),
    hooks: SessionShare.TOOLS.map((tool) => new ToolHook(tool, files.bin)),
    files,
    window: new ShareWindow(join(hubHome, 'share-window.json'), (ask) => maker.make(ask)),
    changed,
  });
  return share;
}
