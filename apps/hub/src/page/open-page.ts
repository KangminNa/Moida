import { join } from 'node:path';
import { ClaudeTalk } from '../claude-talk';
import type { DeskClient } from '../desktop/desk-client';
import type { DesktopHand } from '../desktop/desktop-hand';
import { ChromeDoor } from './chrome-door';
import { DeskChromeHelp } from './chrome-help';
import { ChromeLink, type PageView } from './chrome-link';
import { PageWay } from './page-way';

/** 사람이 앱에서 눌러 붙을 때 기다리는 시간 (ms) */
const ALLOW_MS = 120_000;

export interface OpenPage {
  /** on이 null이면 지금 붙는다 (연결 단추). 켜면 바로 붙는다. busy면(일하는 중) 켜 두기만 하고 그 일이 붙는다 */
  set(on: boolean | null, busy: boolean): void;
  open(): void;
  close(): void;
}

/** Chrome 직접 연결 한 벌 (docs/허브.md 8n장). 데스크톱 손이 없는 컴퓨터에는 없다 */
export function openPage(
  hubHome: string,
  model: string,
  /** 손가락과 그것을 쓰는 손 */
  desk: DeskClient | null,
  desktop: DesktopHand | null,
  env: () => NodeJS.ProcessEnv,
  changed: (view: PageView) => void,
): OpenPage | null {
  if (!desk || !desktop) return null;
  const file = join(hubHome, 'hub-page.json');
  const door = new ChromeDoor();
  const link = new ChromeLink(file, door, changed, undefined, new DeskChromeHelp(desk, door));
  const open = () =>
    new ClaudeTalk(model, ClaudeTalk.prompt('page-prompt.md', 'prompts-hub-page.md', 'hub-page'), {
      args: ['--effort', 'low'],
      env: env(),
    });
  desktop.whole.direct(new PageWay(link, { model, open }));
  const set = async (on: boolean | null, busy: boolean) => {
    if (on !== null) await link.set(on);
    if (on !== false && !busy) await link.connect(ALLOW_MS, true);
  };
  return {
    set: (on, busy) => void set(on, busy),
    open: () => void link.look(),
    close: () => link.close(),
  };
}
