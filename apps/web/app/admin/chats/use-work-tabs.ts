'use client';

import { useCallback, useEffect, useState } from 'react';
import { WORK_VIEW_EVENT } from './use-work-keys';
import type { WorkView } from './WorkStatus';
import { openDirect, openTab, type WorkTabs, writeTabs } from './work-tabs';

/** 작업 화면의 열린 탭과 지금 보는 것 (work-tabs). 주소에 그대로 적어 둔다. adding은 프로젝트 추가 창이 열렸는가,
 *  asked는 채워 둘 글을 들고 왔는가(?ask=): 폰에서도 입력 칸을 먼저 보인다 */
export function useWorkTabs(initial: WorkTabs, adding: boolean, asked: boolean) {
  const [tabs, setTabs] = useState(initial);
  const [view, setView] = useState<WorkView>(
    asked || initial.at || initial.board || initial.direct ? 'main' : 'rail',
  );

  // 주소를 바꿔치기한다 (기록을 쌓지 않는다: 뒤로 가기가 탭마다 걸리지 않게)
  useEffect(() => {
    const url = new URL(window.location.href);
    const params = writeTabs(url.searchParams, tabs);
    if (adding) params.set('add', 'project');
    else params.delete('add');
    params.delete('ask');
    url.search = params.toString();
    // null을 주면 Next가 주소 값(useSearchParams)도 맞춘다: 독이 진행판을 켠 것으로 그린다
    window.history.replaceState(null, '', url);
  }, [tabs, adding]);

  /** 대화 하나를 연다 */
  const open = useCallback((id: string) => {
    setTabs((t) => openTab(t, id));
    setView('main');
  }, []);

  /** 사람이 터미널에서 직접 연 세션을 연다 (허브.md 5p-7) */
  const direct = useCallback((id: string) => {
    setTabs((t) => openDirect(t, id));
    setView('main');
  }, []);

  /** 진행판 열고 닫기 (Alt B, 독의 진행판) */
  const board = useCallback((on?: boolean) => {
    setTabs((t) => ({ ...t, board: on ?? !t.board }));
    setView('main');
  }, []);
  useEffect(() => {
    const shown = (e: Event) => board((e as CustomEvent<string>).detail === 'board');
    window.addEventListener(WORK_VIEW_EVENT, shown);
    return () => window.removeEventListener(WORK_VIEW_EVENT, shown);
  }, [board]);

  return { tabs, setTabs, view, setView, open, direct, board };
}
