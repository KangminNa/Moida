import type { AppCommands } from '../app-commands';
import type { AppMessage } from '../app-message';
import { CODE_LOOKS, type CodeLook } from '../code/code-look';

export type JobKind = 'code' | 'desktop';

/** 새 작업을 어디서 할까 (5d-2장) */
export interface JobPlace {
  readonly kind: JobKind;
  /** 코드 작업의 폴더. 데스크톱 작업이면 null */
  readonly folder: string | null;
  /** 그 저장소의 사본에서 */
  readonly copy: boolean;
}

/** 앱의 코드 · 데스크톱 화면에서 사람이 누른 것 */
export type JobPress =
  /** 지난 작업을 연다. null이면 새 작업 */
  | { readonly do: 'open'; readonly chatId: string | null }
  /** 연 작업에 말하기. 새 작업이면 place의 자리에서 시작 */
  | {
      readonly do: 'send';
      readonly text: string;
      readonly redirect: boolean;
      readonly place: JobPlace;
    }
  /** 이 폴더의 사본에서 할 수 있나 */
  | { readonly do: 'look'; readonly folder: string }
  /** 작업이 일하는 폴더를 파일 탐색기로 */
  | { readonly do: 'folder'; readonly chatId: string }
  /** 작업의 폴더에서 바뀐 것 · 파일 보기 */
  | { readonly do: 'code'; readonly chatId: string; readonly look: CodeLook }
  /** 작업의 전후 사진 보기. again이면 그 페이지를 다시 찍는다 */
  | {
      readonly do: 'shots';
      readonly chatId: string;
      readonly path: string | null;
      readonly again: boolean;
    };

const FOLDER_MAX = 600;
const PATH_MAX = 1000;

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
      return { do: 'code', chatId, look: { what, path } };
    }
    case 'shots': {
      const path = got.str('path') ?? null;
      if (!chatId || (path?.length ?? 0) > PATH_MAX) return null;
      return { do: 'shots', chatId, path, again: got.bool('again') === true };
    }
    case 'look':
      return folder ? { do: 'look', folder } : null;
    case 'send': {
      const text = got.str('text');
      const kind = got.str('kind');
      if (!text || (kind !== 'code' && kind !== 'desktop')) return null;
      const place = { kind, folder, copy: got.bool('copy') === true } as const;
      return { do: 'send', text, redirect: got.bool('redirect') === true, place };
    }
    default:
      return null;
  }
}
