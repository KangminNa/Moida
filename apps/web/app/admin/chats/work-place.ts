import type { HubRepo } from '../../_hub/types';

// 새 세션이 일할 자리 (O2 2026-12-22, docs/허브.md 5n): 폴더, 그리고 그 저장소의 사본에서 할지 원본에서 할지. 기본은 사본

/** 화면에서 고른 것. from: 사본을 시작할 브랜치 (null이면 원본의 지금 커밋) */
export type WorkPlace = { workDir: string | null; copy: boolean; from: string | null };

export const NO_PLACE: WorkPlace = { workDir: null, copy: true, from: null };

/** 고른 폴더를 그 컴퓨터에 물은 답 (useHubRepo) */
type Look = { data: HubRepo | null; error: string | null; status: number | null };

/** 사본을 만들 수 없는 까닭 (앱의 repo.state) */
const WHY_NOT: Readonly<Record<string, string>> = {
  no_git: 'git이 없는 컴퓨터라 원본에서 일해요',
  no_folder: '컴퓨터에 없는 폴더예요. 경로를 확인해 주세요',
  not_a_repo: 'git 저장소가 아니라서 원본에서 일해요',
  subfolder: '저장소 안쪽 폴더라 원본에서 일해요. 사본은 저장소의 맨 위 폴더에서 만들어요',
  empty: '커밋이 없는 저장소라 원본에서 일해요',
  submodules: '서브모듈이 있는 저장소라 원본에서 일해요',
  not_granted: '파일 쓰기 권한이 없는 폴더예요',
};

/** 폴더를 아직 보는 중인가 (그동안 보내지 않는다: 사본인지 원본인지 정해지지 않았다) */
export function placeWaiting(place: WorkPlace, look: Look): boolean {
  return place.workDir !== null && look.status === null;
}

/** POST /api/chats에 싣는 칸 */
export function placeBody(
  place: WorkPlace,
  look: Look,
): { workDir?: string; copy?: { from?: string } } {
  if (place.workDir === null) return {};
  if (!look.data?.git || !place.copy) return { workDir: place.workDir };
  return { workDir: place.workDir, copy: place.from ? { from: place.from } : {} };
}

/** 어디에서 어떻게 일하는지 한 줄 */
export function placeNote(place: WorkPlace, look: Look): string | null {
  if (place.workDir === null) return null;
  if (look.status === null) return '폴더를 보는 중…';
  if (look.status === 409) return '꺼진 컴퓨터라 사본을 만들 수 없어요. 켜지면 원본에서 일해요';
  if (!look.data) return look.error;
  if (!look.data.git)
    return WHY_NOT[look.data.reason ?? ''] ?? '사본을 만들 수 없어 원본에서 일해요';
  if (!place.copy) return '원본 폴더의 파일을 바로 고쳐요';
  const left = look.data.changed;
  return `새 브랜치의 사본에서 일하고 원본은 그대로 둬요${
    left > 0 ? `. 원본에서 커밋하지 않은 파일 ${left}개는 사본에 없어요` : ''
  }`;
}
