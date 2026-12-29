import { join } from 'node:path';
import type { AppBridge } from '../app-bridge';
import type { LiveLine } from '../ask/live-line';
import type { Buddy } from '../buddy/buddy';
import { Git } from '../workspace/git';
import type { Workspaces } from '../workspace/workspaces';
import { EditBook } from './edit-book';
import { FilePlaces } from './file-places';
import { type ModaWork, ModaWorks } from './moda-works';
import { OverlapDesk } from './overlap-desk';
import { OverlapMail } from './overlap-mail';

export interface OverlapNeeds {
  readonly bridge: () => AppBridge;
  readonly buddy: () => Buddy;
  readonly workspaces: () => Pick<Workspaces, 'copies' | 'seeCode'>;
}

export interface OpenOverlap {
  readonly desk: OverlapDesk;
  /** 직접 연 세션이 고친 파일 */
  readonly book: EditBook;
  works(skips: (dir: string | null) => boolean): ModaWork[];
  /** 러너의 live 줄. 러너가 꺼지면 null */
  heard(line: LiveLine | null): void;
  /** 로그아웃 */
  forget(): void;
}

/** 같은 파일을 고치는 세션 알려 주기의 조립 (5p-6): 고친 파일 → 저장소 안의 경로 → 서버에 알릴 것, 그리고 서버가 찾은 것 → 화면과 O.D */
export function openOverlap(
  hubHome: string,
  needs: OverlapNeeds,
  /** 알릴 것이 바뀌었다 */
  changed: () => void,
  /** 앱 안의 러너에 글의 자리를 알린다 */
  useNotes: (dir: string) => void,
): OpenOverlap {
  const places = new FilePlaces(new Git(hubHome));
  const book = new EditBook(places, changed);
  const moda = new ModaWorks({
    places,
    book,
    changed,
    copies: () => needs.workspaces().copies,
    changes: async (dir) => {
      const seen = await needs.workspaces().seeCode(dir, { what: 'changes', path: '' });
      return (seen.value as { files: { path: string; kind: string }[] } | null)?.files ?? null;
    },
  });
  const mail = new OverlapMail(join(hubHome, 'overlap-notes'));
  useNotes(mail.dir);
  const desk = new OverlapDesk({
    show: (view) => needs.bridge().tell('overlaps', view),
    tell: (key, said) => needs.buddy().tells(key, said),
    within: (chatId, path) => moda.within(chatId, path),
    mail: (chatId, text) => mail.put(chatId, text),
  });
  return {
    desk,
    book,
    works: (skips) => moda.shared(skips),
    heard: (line) => (line ? moda.heard(line) : moda.halt()),
    forget: () => {
      moda.clear();
      desk.clear();
    },
  };
}
