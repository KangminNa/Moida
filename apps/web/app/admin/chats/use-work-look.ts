'use client';

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { listOf, type SideTab, sideOf } from './work-side';
import type { WorkTabs } from './work-tabs';

// 작업 화면의 접은 칸과 폭 (2026-12-30, 앱의 theme.js와 같은 취향: 이 브라우저에만 남긴다)

const KEY = 'moida-work-look';
/** 오른쪽 칸이 보이는 폭 (work.css의 1100px와 같다) */
const WIDE = '(min-width: 1101px)';

type Look = { left: boolean; right: boolean };

function saved(): Partial<Look> {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? '{}') as unknown;
    return typeof kept === 'object' && kept !== null ? (kept as Partial<Look>) : {};
  } catch {
    return {}; // 저장소를 못 쓰면 이 화면을 닫을 때까지만
  }
}

export function useWorkLook() {
  const [look, setLook] = useState<Look>({ left: true, right: true });
  useEffect(() => {
    const { left = true, right = true } = saved();
    setLook({ left: left === true, right: right === true });
  }, []);
  const fold = useCallback((side: keyof Look) => {
    setLook((now) => {
      const next = { ...now, [side]: !now[side] };
      try {
        localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        // 위와 같다
      }
      return next;
    });
  }, []);
  return { ...look, fold };
}

function watchWidth(tell: () => void): () => void {
  const query = window.matchMedia(WIDE);
  query.addEventListener('change', tell);
  return () => query.removeEventListener('change', tell);
}

/** 오른쪽 칸을 함께 보일 만큼 넓은가. 서버의 첫 그림은 넓은 것으로 */
function useWide(): boolean {
  return useSyncExternalStore(
    watchWidth,
    () => window.matchMedia(WIDE).matches,
    () => true,
  );
}

/** 오른쪽 칸: 보고 있는 탭과, 코드 화면이 목록을 그릴 자리 */
export function useWorkSide(tabs: WorkTabs, chat: boolean, code: boolean) {
  const wide = useWide();
  /** 사람이 고른 탭. 다른 작업이나 다른 것(대화 · 변경 · 파일)을 보면 처음으로 */
  const [picked, setPicked] = useState<{ on: string; tab: SideTab } | null>(null);
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const at = tabs.direct ?? tabs.at;
  const on = `${at}:${tabs.pane}`;
  const wanted =
    picked?.on === on ? picked.tab : sideOf(tabs.pane, chat, code || tabs.direct !== null);
  // 좁으면 파일 목록이 이 칸에 오지 않는다
  const tab = !wide && wanted === 'files' ? 'branch' : wanted;
  return {
    tab,
    wide,
    setSlot,
    pick: (next: SideTab) => setPicked({ on, tab: next }),
    /** 그 작업의 코드 화면에 줄 자리. 좁으면 없다 (목록은 파일 옆에) */
    of: (id: string) => (wide && id === at ? { list: listOf(tab), slot } : undefined),
  };
}
