import { join } from 'node:path';
import { ClaudeTalk } from '../claude-talk';
import type { DesktopHand } from '../desktop/desktop-hand';
import { ChromeDoor } from './chrome-door';
import { ChromeLink, type PageView } from './chrome-link';
import { PageWay } from './page-way';

/** 사람이 앱에서 눌러 붙을 때 Chrome의 묻는 창을 기다리는 시간 (ms) */
const ALLOW_MS = 120_000;

export interface OpenPage {
  /** on이 null이면 지금 붙는다 (연결 단추) */
  set(on: boolean | null): void;
  open(): void;
  close(): void;
}

/** Chrome 직접 연결 한 벌 (docs/허브.md 8n장). 데스크톱 손이 없는 컴퓨터에는 없다 */
export function openPage(
  hubHome: string,
  model: string,
  desktop: DesktopHand | null,
  env: () => NodeJS.ProcessEnv,
  changed: (view: PageView) => void,
): OpenPage | null {
  if (!desktop) return null;
  const link = new ChromeLink(join(hubHome, 'hub-page.json'), new ChromeDoor(), changed);
  const open = () =>
    new ClaudeTalk(model, ClaudeTalk.prompt('page-prompt.md', 'prompts-hub-page.md', 'hub-page'), {
      args: ['--effort', 'low'],
      env: env(),
    });
  desktop.whole.direct(new PageWay(link, { model, open }));
  return {
    set: (on) => void (on === null ? link.connect(ALLOW_MS) : link.set(on)),
    open: () => void link.look(),
    close: () => link.close(),
  };
}
