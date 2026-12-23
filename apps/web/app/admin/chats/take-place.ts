import type { ChatFolder, HubRepo } from '../../_hub/types';
import type { Takeover } from '../../_task/types';
import { NO_PLACE, placeBody } from './work-place.ts';

// 이어받을 자리 (O5c 2026-12-23, docs/팀.md 8장): 올라간 코드를 받아 내 폴더의 새 브랜치에서 시작하거나, 이야기만 이어받는다

export type TakeFrom = { chatId: string } | { sessionId: string };

type Code = Takeover['code'];
type Look = { data: HubRepo | null; error: string | null; status: number | null };

/** 받아 올 수 있는 코드인가: 원격에 올라간 브랜치가 있다 */
export function canBring(code: Code): code is NonNullable<Code> & { repo: string; branch: string } {
  return (
    code !== null &&
    (code.state === 'ready' || code.state === 'part') &&
    code.repo !== null &&
    code.branch !== null
  );
}

/** 저절로 고르는 폴더: 같은 저장소이고 쓸 수 있는 첫 폴더 */
export function sameFolder(folders: readonly ChatFolder[]): string | null {
  return folders.find((f) => f.same === true && f.granted === 'write')?.path ?? null;
}

/** 이 폴더로 코드를 받아 오는가. 다른 저장소인 것이 확실하면 아니다 (모르면 앱이 받기 전에 다시 견준다) */
export function brings(
  code: Code,
  story: boolean,
  dir: string | null,
  folders: readonly ChatFolder[],
): boolean {
  return (
    !story && dir !== null && canBring(code) && folders.find((f) => f.path === dir)?.same !== false
  );
}

/** POST /api/chats에 싣는 칸. bring이 아니면 고른 폴더의 지금 커밋에서 (새 세션과 같다) */
export function takeBody(
  takeover: TakeFrom & { turn: number },
  dir: string | null,
  bring: boolean,
  code: Code,
  look: Look,
) {
  if (dir && bring && canBring(code))
    return { takeover, workDir: dir, copy: { from: code.branch, fetch: true, repo: code.repo } };
  return { takeover, ...placeBody({ ...NO_PLACE, workDir: dir }, look) };
}

/** 원본의 코드가 어떤지 한 줄. 이름 없이 수만 */
export function codeNote(code: Code): string {
  if (!code) return '코드 없이 나눈 대화예요. 이야기만 이어받아요';
  if (code.state === 'unknown')
    return '원본의 컴퓨터에 물어보지 못해 코드가 올라가 있는지 확인하지 못했어요. 이야기만 이어받아요';
  if (code.state === 'none') return '원격 저장소에 올리지 않은 코드예요. 이야기만 이어받아요';
  if (code.state === 'ready') return '코드가 모두 원격 저장소에 올라가 있어요';
  const left = [
    code.commits > 0 && `커밋 ${code.commits}개`,
    code.files > 0 && `파일 ${code.files}개`,
  ].filter(Boolean);
  return `아직 올리지 않은 ${left.join(' · ')}가 빠져요`;
}
