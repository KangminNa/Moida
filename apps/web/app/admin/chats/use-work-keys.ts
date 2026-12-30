'use client';

import { useEffect, useRef } from 'react';

/** 작업 화면의 키가 부르는 일 */
type WorkKeys = {
  palette: () => void;
  fresh: () => void;
  step: (by: 1 | -1) => void;
  board: () => void;
  split: () => void;
  fold: () => void;
};

/** 독의 "작업 · 진행판"이 이미 연 작업 화면에 보내는 신호 (탭이 닫히지 않게 페이지를 새로 열지 않는다) */
export const WORK_VIEW_EVENT = 'moida:work-view';

// 작업 화면 전체의 키 (입력 칸 안에서도 돈다: 조합키만 쓴다). ⌘K 고르기 · Alt N 새 작업 · Alt ↑↓ 옮기기 · Alt B 진행판 · ⌘\ 나란히 · ⌘J 오른쪽 칸
export function useWorkKeys(does: WorkKeys): void {
  const latest = useRef(does);
  useEffect(() => {
    latest.current = does;
  });
  useEffect(() => {
    function pressed(e: KeyboardEvent): (() => void) | null {
      const now = latest.current;
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'k') return now.palette;
      if (mod && e.key === '\\') return now.split;
      if (mod && e.key.toLowerCase() === 'j') return now.fold;
      if (!e.altKey) return null;
      if (e.code === 'KeyN') return now.fresh;
      if (e.code === 'KeyB') return now.board;
      if (e.key === 'ArrowUp') return () => now.step(-1);
      return e.key === 'ArrowDown' ? () => now.step(1) : null;
    }
    function keys(e: KeyboardEvent) {
      if (e.defaultPrevented) return; // 코드 편집기가 쓴 키 (줄 옮기기 Alt ↑↓)
      const run = pressed(e);
      if (!run) return;
      e.preventDefault();
      run();
    }
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  }, []);
}
