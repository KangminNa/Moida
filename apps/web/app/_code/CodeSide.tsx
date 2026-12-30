import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';

/** 파일 목록이 들어갈 자리: 없으면(undefined) 파일의 왼쪽, 작업 화면이면 오른쪽 칸, 그 칸이 다른 것을 보이는 동안(null)은 숨긴다 */
export type CodeSlot = HTMLElement | null | undefined;

// 파일 목록을 그 자리에 그린다 (2026-12-30): 목록과 편집기가 고른 파일 · 메모를 한곳에서 들고, 보이는 자리만 옮긴다
export function CodeSide({ slot, children }: { slot: CodeSlot; children: ReactNode }) {
  if (slot === undefined) return children;
  return slot && createPortal(children, slot);
}
