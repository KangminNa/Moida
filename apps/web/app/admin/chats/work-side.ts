import type { WorkPane } from './work-tabs';

/** 오른쪽 칸의 탭. 앞의 넷은 앱(apps/hub/app/side.js)과 같고 컴퓨터(권한 · 세션 모으기)는 웹에만 있다 */
export type SideTab = 'files' | 'branch' | 'acts' | 'screen' | 'pc';

export const SIDES: readonly { key: SideTab; name: string; icon: string }[] = [
  { key: 'files', name: '파일', icon: 'docs' },
  { key: 'branch', name: '브랜치', icon: 'branch' },
  { key: 'acts', name: '한 동작', icon: 'checks' },
  { key: 'screen', name: '화면', icon: 'desktop' },
  { key: 'pc', name: '컴퓨터', icon: 'device' },
];

/** 고르지 않았을 때의 탭: 가운데에서 보는 것을 따르고, 대화를 보면 코드 작업은 브랜치 · 나머지는 화면. 새 작업이면 컴퓨터 목록 */
export function sideOf(pane: WorkPane, chat: boolean, code: boolean): SideTab {
  if (code && pane === 'files') return 'files';
  return code || !chat ? 'branch' : 'screen';
}

/** 그 탭의 목록을 그리는 코드 화면. 목록이 없는 탭이면 null */
export function listOf(tab: SideTab): Exclude<WorkPane, 'chat'> | null {
  if (tab === 'files') return 'files';
  return tab === 'branch' ? 'changes' : null;
}
