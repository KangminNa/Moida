import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { AppCommands } from '../app-commands';
import { ClaudeTalk } from '../claude-talk';
import type { DeskClient } from '../desktop/desk-client';
import type { DesktopHand } from '../desktop/desktop-hand';
import { type FlowView, SiteFlows } from '../flow/site-flows';
import type { HubBooks } from '../hub-books';
import { ApiJudge } from '../site/api-judge';
import { SiteApis } from '../site/site-apis';
import { HubTeach } from '../teach/hub-teach';
import { TeachAfter } from '../teach/teach-after';
import { TeachFront } from '../teach/teach-front';
import { HubWalks } from '../walk/hub-walks';
import { ChromeDoor } from './chrome-door';
import { DeskChromeHelp } from './chrome-help';
import { ChromeLink, type PageView } from './chrome-link';
import { IconTeach } from './icon-teach';
import { PageLater } from './page-later';
import { PageWay } from './page-way';

/** 사람이 앱에서 눌러 붙을 때 기다리는 시간 (ms) */
const ALLOW_MS = 120_000;

export interface OpenPage {
  /** on이 null이면 지금 붙는다 (연결 단추). 켜면 바로 붙는다. busy면(일하는 중) 켜 두기만 하고 그 일이 붙는다 */
  set(on: boolean | null, busy: boolean): void;
  open(): void;
  close(): void;
  /** 배운 읽기 API의 책(8o장)과 새것을 확인할 사이트들(8p장). 서버에 붙을 때마다 */
  use(books: HubBooks): void;
  /** 배운 API 하나 지우기 (앱의 권한 탭) */
  forget(id: string): void;
  /** 이어서 할 동작을 보일 곳 (run-board.ts). 이 컴퓨터 안에서만 */
  planned(show: PageWay['planned']): void;
  /** 새것 확인 켜고 끄기. null이면 지우기 */
  flow(id: string, on: boolean | null): void;
  /** 멈춰 둔 화면에서 누르기 (8r장) */
  readonly later: PageLater;
  /** 메뉴 알아보기 (8n-9장) */
  readonly walks: HubWalks;
  /** 한 번 보여 주면 배운다 (8r-2장) */
  readonly teach: HubTeach;
  /** 사람이 고친 것으로 나아진다 (8r-3장) */
  readonly after: TeachAfter;
  /** 오래 쉬었어도 이어 둘까 */
  keep(ask: () => Promise<boolean>): void;
}

/** 앱의 권한 탭에서 누른 것들 */
export function pageCommands(
  page: OpenPage | null,
  /** 일하는 중인가 */
  busy: () => boolean,
): Pick<AppCommands, 'page' | 'siteApiOff' | 'siteFlow'> {
  return {
    page: (on) => page?.set(on, busy()),
    siteApiOff: (id) => page?.forget(id),
    siteFlow: (id, on) => page?.flow(id, on),
  };
}

/** 앱 화면의 권한 탭 (core → 앱 page): 스위치와 배운 API들 · 새것을 확인하는 사이트들 */
export interface PageScreen extends PageView {
  readonly apis: readonly { id: string; site: string; name: string; what: string }[];
  readonly flows: readonly FlowView[];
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
  let flows: SiteFlows | null = null;
  const show = (view: PageView) =>
    changed({
      ...view,
      apis: (sites?.list ?? []).map(({ id, site, name, what }) => ({ id, site, name, what })),
      flows: flows?.views ?? [],
    });
  const link = new ChromeLink(file, door, show, undefined, new DeskChromeHelp(desk, door));
  const judge = new ApiJudge(talk('api-prompt.md', 'prompts-hub-api.md', 'hub-api'));
  const apis = new SiteApis({ link, judge });
  sites = apis;
  const watching = new SiteFlows({
    value: (args, signal) => apis.value(args, signal, (url) => desktop.whole.notConsole(url)),
    show: () => show(link.view()),
  });
  flows = watching;
  const open = talk('page-prompt.md', 'prompts-hub-page.md', 'hub-page');
  const way = new PageWay(link, { model, open });
  const icons = new IconTeach(link);
  way.labels = (url) => icons.labels(url);
  way.guessed = (label) => icons.guessed(label);
  way.eyes = { model, open: talk('icons-prompt.md', 'prompts-hub-icons.md', 'hub-icons') };
  const needs = {
    wire: async () => {
      // 누른 것이 켜겠다는 뜻이다
      await link.set(true);
      return link.connect(ALLOW_MS, true);
    },
    used: () => link.used(),
    check: (url: string) => desktop.whole.notConsole(url),
    labels: (url: string) => icons.labels(url),
    eyes: way.eyes,
    wait: (ms: number) => sleep(ms),
  };
  const walks = new HubWalks(needs);
  const front = new TeachFront(desk);
  const teach = new HubTeach({
    ...needs,
    alive: () => link.open !== null,
    front: () => front.now(),
    now: Date.now,
  });
  const after = new TeachAfter({
    ...needs,
    wire: () => link.open,
    alive: () => link.open !== null,
    now: Date.now,
  });
  teach.starts = () => after.begin();
  after.changed = (view) => teach.beside(view);
  desktop.whole.direct(way, apis, icons);
  desktop.whole.after = after;
  const set = async (on: boolean | null, busy: boolean) => {
    if (on !== null) await link.set(on);
    if (on !== false && !busy) await link.connect(ALLOW_MS, true);
  };
  return {
    set: (on, busy) => void set(on, busy),
    open: () => void link.look(),
    close: () => {
      walks.stop();
      teach.stop();
      after.close();
      watching.close();
      link.close();
    },
    use: (books) => {
      books.flows = watching;
      books.learns = { icons, teach };
      icons.use(books.labels);
      way.maps = books.maps;
      walks.use(books);
      after.use(books.notes.routines);
      teach.use({ routines: books.notes.routines, labels: books.labels, maps: books.maps });
      const book = books.sites;
      book.changed = () => show(link.view());
      apis.use(book);
      book.changed();
    },
    walks,
    teach,
    after,
    planned: (show) => {
      way.planned = show;
    },
    later: new PageLater(
      link,
      (url) => {
        // 사람이 앱에서 누른 것을 앱이 대신 누른다: 페이지에서 사람이 한 것으로 듣지 않는다
        after.begin();
        desktop.whole.notConsole(url);
      },
      (ms) => sleep(ms),
    ),
    keep: (ask) => {
      link.keep = ask;
    },
    forget: (id) => apis.forget(id),
    flow: (id, on) => {
      if (on === null) watching.remove(id);
      else watching.turn(id, on);
    },
  };
}
