import type { AppCommands } from '../app-commands';
import type { AppMessage } from '../app-message';
import { CODE_LOOKS, type CodeLook } from '../code/code-look';
import { type LivePress, readLive } from '../live/live-press';
import type { ShipWish } from '../ship/ship-run';
import { SHIP_ACTS } from '../ship/ship-words';
import { readMore, type TalkMore } from './talk-more';

export type JobKind = 'code' | 'desktop';

/** 새 작업을 어디서 할까 (5d-2장) */
export interface JobPlace {
  readonly kind: JobKind;
  /** 코드 작업의 폴더. 데스크톱 작업이면 null */
  readonly folder: string | null;
  /** 그 저장소의 사본에서 */
  readonly copy: boolean;
  /** 같은 일을 맡길 후보들. 하나에게만 맡기면 없다 */
  readonly rivals?: readonly RivalWish[];
}

/** 후보 하나 (docs/허브.md 5t장). model이 비면 그 엔진의 기본 */
export interface RivalWish {
  readonly engine: string;
  readonly model: string;
}

/** 앱의 코드 · 데스크톱 화면에서 사람이 누른 것 */
export type JobPress =
  /** 브라우저 탭 (5d-10장) */
  | LivePress
  /** 지난 작업을 연다. null이면 새 작업 */
  | { readonly do: 'open'; readonly chatId: string | null }
  /** 연 작업에 말하기. 새 작업이면 place의 자리에서 시작 */
  | {
      readonly do: 'send';
      readonly text: string;
      /** 메모(5d-5장)를 붙인 말이면 그 가운데 사람이 쓴 글만. 붙인 것이 없으면 null */
      readonly said: string | null;
      readonly redirect: boolean;
      readonly place: JobPlace;
      readonly more: TalkMore;
    }
  /** 이 폴더의 사본에서 할 수 있나 */
  | { readonly do: 'look'; readonly folder: string }
  /** 작업이 일하는 폴더를 파일 탐색기로 */
  | { readonly do: 'folder'; readonly chatId: string }
  /** 작업의 폴더에서 바뀐 것 · 파일 보기 */
  | {
      readonly do: 'code';
      readonly chatId: string;
      /** 후보의 사본에서 볼 때 그 사본의 id. 작업의 폴더면 null */
      readonly copy: string | null;
      readonly look: CodeLook;
    }
  /** 맡길 수 있는 후보와 남은 구독 */
  | { readonly do: 'engines' }
  /** 고를 수 있는 모델 · 생각 정도. null이면 새 작업의 것 */
  | { readonly do: 'options'; readonly chatId: string | null }
  /** 작업의 후보들을 견준다. null이면 그만 본다 */
  | { readonly do: 'rivals'; readonly chatId: string | null }
  /** 후보 하나를 고른다. taskId가 null이면 모두 쓰지 않는다 */
  | {
      readonly do: 'pick';
      readonly chatId: string;
      readonly turn: number;
      readonly version: number;
      readonly taskId: string | null;
    }
  /** 브랜치 칸: 커밋 · 올리기 · PR의 지금 (5d-4장) */
  | { readonly do: 'shipLook'; readonly chatId: string }
  /** 고른 파일을 커밋하고 어디까지 */
  | { readonly do: 'ship'; readonly chatId: string; readonly wish: ShipWish }
  /** 열린 PR의 CI 이어 고치기 켜기 · 끄기 */
  | { readonly do: 'shipFollow'; readonly chatId: string; readonly on: boolean }
  /** 작업(후보면 그 후보의 일)의 전후 사진 보기. again이면 그 페이지를 다시 찍는다 */
  | {
      readonly do: 'shots';
      readonly chatId: string;
      readonly path: string | null;
      readonly again: boolean;
    };

const FOLDER_MAX = 600;
const PATH_MAX = 1000;
const RIVALS_MAX = 3;
const FILES_MAX = 500;
const TITLE_MAX = 200;
const BODY_MAX = 20_000;

/** 화면이 보낸 job 한 줄. 모양이 틀리면 버린다 */
export function pressJob(got: AppMessage, commands: Pick<AppCommands, 'job'>): void {
  const press = readJob(got);
  if (press) commands.job(press);
}

function readJob(got: AppMessage): JobPress | null {
  const chatId = got.uuid('chatId');
  const folder = got.str('folder')?.trim() || null;
  if ((folder?.length ?? 0) > FOLDER_MAX) return null;
  switch (got.str('do')) {
    case 'open':
      return { do: 'open', chatId };
    case 'folder':
      return chatId ? { do: 'folder', chatId } : null;
    case 'code': {
      const what = CODE_LOOKS.find((w) => w === got.str('what'));
      const path = got.str('path') ?? '';
      if (!chatId || !what || path.length > PATH_MAX) return null;
      return { do: 'code', chatId, copy: got.uuid('copy'), look: { what, path } };
    }
    case 'shots': {
      const path = got.str('path') ?? null;
      if (!chatId || (path?.length ?? 0) > PATH_MAX) return null;
      return { do: 'shots', chatId, path, again: got.bool('again') === true };
    }
    case 'live':
      return readLive(got);
    case 'shipLook':
      return chatId ? { do: 'shipLook', chatId } : null;
    case 'shipFollow': {
      const on = got.bool('on');
      return chatId && on !== undefined && on !== null ? { do: 'shipFollow', chatId, on } : null;
    }
    case 'ship': {
      const wish = readShip(got);
      return chatId && wish ? { do: 'ship', chatId, wish } : null;
    }
    case 'engines':
      return { do: 'engines' };
    case 'options':
      return { do: 'options', chatId };
    case 'rivals':
      return { do: 'rivals', chatId };
    case 'pick': {
      const { turn, version } = got.msg;
      const taskId = got.uuid('taskId');
      if (!chatId || !Number.isInteger(turn) || !Number.isInteger(version)) return null;
      // 고른 것이 없으면 none을 밝혀야 한다: 빠뜨린 것이 모두 버리기가 되지 않게
      if ((taskId === null) !== (got.bool('none') === true)) return null;
      return { do: 'pick', chatId, turn: Number(turn), version: Number(version), taskId };
    }
    case 'look':
      return folder ? { do: 'look', folder } : null;
    case 'send': {
      const text = got.str('text') ?? '';
      const more = readMore(got);
      const kind = got.str('kind');
      if (!more || (!text && more.photos.length === 0)) return null;
      if (kind !== 'code' && kind !== 'desktop') return null;
      const rivals = readRivals(got.msg.rivals);
      if (rivals === null) return null;
      const place = { kind, folder, copy: got.bool('copy') === true, rivals } as const;
      const said = got.str('said');
      return { do: 'send', text, said, redirect: got.bool('redirect') === true, place, more };
    }
    default:
      return null;
  }
}

function readShip(got: AppMessage): ShipWish | null {
  const act = SHIP_ACTS.find((a) => a === got.str('act'));
  const title = got.str('title')?.trim() ?? '';
  const body = got.str('body')?.trim() ?? '';
  const { files } = got.msg;
  if (!act || !title || title.length > TITLE_MAX || body.length > BODY_MAX) return null;
  if (!Array.isArray(files) || files.length > FILES_MAX) return null;
  if (!files.every((f) => typeof f === 'string' && f !== '' && f.length <= PATH_MAX)) return null;
  return { act, files, except: [], title, body, follow: got.bool('follow') ?? null };
}

function readRivals(raw: unknown): RivalWish[] | null {
  if (raw === undefined) return [];
  if (!Array.isArray(raw) || raw.length > RIVALS_MAX) return null;
  const rows = raw.map((r) => (typeof r === 'object' && r !== null ? r : {}));
  return rows.every((r) => typeof r.engine === 'string' && typeof r.model === 'string')
    ? rows.map(({ engine, model }) => ({ engine, model }))
    : null;
}
