import { join } from 'node:path';
import type { AppBridge } from '../app-bridge';
import type { AppCommands } from '../app-commands';
import type { HubBooks } from '../hub-books';
import { LabelBook } from '../label-book';
import { type OpenPage, openPage, pageCommands } from '../page/open-page';
import { MarkLinger } from './desk-aim';
import type { DeskClient } from './desk-client';
import { ClaudeEyes, type Eyes } from './desk-eyes';
import { DeskWays } from './desk-ways';
import { DesktopHand } from './desktop-hand';
import { labelsView } from './open-labels';
import { mapsView } from './open-maps';
import { SeatChoice } from './open-seat';
import { sheetsView } from './open-sheets';

export interface OpenDesktop {
  /** 화면의 흐름을 보고 다루는 모델 (V1) */
  readonly eyes: Eyes;
  /** 손가락이 없는 컴퓨터(Linux)에는 없다 */
  readonly hand: DesktopHand | null;
  /** Chrome 직접 연결 (8n장) */
  readonly page: OpenPage | null;
  /** 서버에 붙을 때마다 그 서버의 책으로 */
  use(books: HubBooks): void;
  /** 앱 화면에 지금 모습을 알린다 */
  open(): void;
  /** 앱 화면에서 누른 것들. busy는 일하는 중인가 */
  commands(
    busy: () => boolean,
  ): ReturnType<typeof pageCommands> &
    Pick<AppCommands, 'seat' | 'sheetOff' | 'labelOff' | 'mapOff'>;
  /** Moda 자리에 옮겨 둔 창을 바로 돌려놓고 (5i-2장) 메뉴 알아보기를 멈춘다 */
  leave(): Promise<void>;
}

/** 데스크톱 손 한 벌. bridge는 나중에 만들어지고 표시는 일할 때만 오니 늦게 묶는다 */
export function openDesktop(
  hubHome: string,
  desk: DeskClient | null,
  /** 이 컴퓨터의 claude: 있을 때만 화면을 본다. 빠른 모델이 두 번 막히면 sonnet */
  claude: {
    readonly model: string;
    readonly here: () => boolean;
    readonly env: () => NodeJS.ProcessEnv;
  },
  bridge: () => AppBridge,
  server: () => string | null,
): OpenDesktop {
  const eyes = new ClaudeEyes([claude.model, 'sonnet'], claude.here, 'claude', claude.env);
  const marks = new MarkLinger((m) => bridge().mark(m));
  const seat = new SeatChoice(hubHome, (view) => bridge().tell('seat', view));
  const mark = (m: Parameters<MarkLinger['mark']>[0]) => marks.mark(m);
  const ways = new DeskWays(join(hubHome, 'hub-ways.json'));
  const hand = desk
    ? new DesktopHand(desk, undefined, mark, eyes, server, () => seat.side, ways)
    : null;
  if (hand) {
    hand.seat.moved = (box) => bridge().tell('seatAt', { box });
    hand.stage.told = (at) => bridge().tell('workAt', at ?? { box: null, behind: false });
  }
  const page = openPage(hubHome, claude.model, desk, hand, claude.env, (view) =>
    bridge().tell('page', view),
  );
  let used: HubBooks | null = null;
  return {
    eyes,
    hand,
    page,
    use: (books) => {
      used = books;
      const { routines } = books.notes;
      hand?.whole.notes.use(books.notes);
      page?.use(books);
      routines.changed = () => {
        bridge().tell('sheets', sheetsView(routines));
        page?.teach.show();
      };
      const { labels, maps } = books;
      labels.changed = () => bridge().tell('labels', labelsView(labels));
      maps.changed = () => bridge().tell('maps', mapsView(maps));
      if (!hand) return;
      maps.changed();
      routines.changed();
      labels.changed();
    },
    open: () => {
      page?.open();
      if (!hand) return;
      seat.show();
    },
    commands: (busy) => ({
      ...pageCommands(page, busy),
      seat: (side) => hand && seat.set(side, hand.seat),
      sheetOff: (id) => used?.notes.routines.forget(id),
      labelOff: (id) => {
        const gone = used?.labels.list.find((l) => LabelBook.id(l) === id);
        used?.labels.forget(id);
        // 지도에 남은 같은 이름이 되살리지 않게
        if (gone) used?.maps.unnamed(gone.site, (l) => LabelBook.id(l) === id);
      },
      mapOff: (site) => {
        used?.maps.forget(site);
        page?.walks.forget(site);
      },
    }),
    leave: async () => {
      page?.walks.stop();
      page?.teach.stop();
      await hand?.seat.leaveAll();
    },
  };
}
