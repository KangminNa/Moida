import { join } from 'node:path';
import { ClaudeTalk } from '../claude-talk';
import type { DeskClient } from '../desktop/desk-client';
import type { DesktopHand } from '../desktop/desktop-hand';
import { ApiJudge } from '../site/api-judge';
import { type SaveCard, SiteApis } from '../site/site-apis';
import type { SiteBook } from '../site/site-book';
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
  /** 배운 읽기 API의 책 (8o장). 서버에 붙을 때마다 */
  use(book: SiteBook): void;
  /** 배운 API 하나 지우기 (앱의 권한 탭) */
  forget(id: string): void;
}

/** 앱 화면의 권한 탭 (core → 앱 page): 스위치와 배운 API들 */
export interface PageScreen extends PageView {
  readonly apis: readonly { id: string; site: string; name: string; what: string }[];
}

/** Chrome 직접 연결 한 벌 (docs/허브.md 8n장). 데스크톱 손이 없는 컴퓨터에는 없다 */
export function openPage(
  hubHome: string,
  model: string,
  /** 손가락과 그것을 쓰는 손 */
  desk: DeskClient | null,
  desktop: DesktopHand | null,
  env: () => NodeJS.ProcessEnv,
  changed: (view: PageScreen) => void,
  consent: (card: SaveCard) => Promise<boolean>,
): OpenPage | null {
  if (!desk || !desktop) return null;
  const file = join(hubHome, 'hub-page.json');
  const door = new ChromeDoor();
  const talk = (built: string, source: string, mark: string) => () =>
    new ClaudeTalk(model, ClaudeTalk.prompt(built, source, mark), {
      args: ['--effort', 'low'],
      env: env(),
    });
  let sites: SiteApis | null = null;
  const show = (view: PageView) =>
    changed({
      ...view,
      apis: (sites?.list ?? []).map(({ id, site, name, what }) => ({ id, site, name, what })),
    });
  const link = new ChromeLink(file, door, show, undefined, new DeskChromeHelp(desk, door));
  const judge = new ApiJudge(talk('api-prompt.md', 'prompts-hub-api.md', 'hub-api'));
  const apis = new SiteApis({ link, judge, consent });
  sites = apis;
  const open = talk('page-prompt.md', 'prompts-hub-page.md', 'hub-page');
  desktop.whole.direct(new PageWay(link, { model, open }), apis);
  const set = async (on: boolean | null, busy: boolean) => {
    if (on !== null) await link.set(on);
    if (on !== false && !busy) await link.connect(ALLOW_MS, true);
  };
  return {
    set: (on, busy) => void set(on, busy),
    open: () => void link.look(),
    close: () => link.close(),
    use: (book) => {
      book.changed = () => show(link.view());
      apis.use(book);
      book.changed();
    },
    forget: (id) => apis.forget(id),
  };
}
