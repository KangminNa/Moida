'use client';

import { useCallback, useSyncExternalStore } from 'react';
import { type CodeDesk, EMPTY_DESK } from './code-notes';

// 폴더 하나의 줄 메모와 저장하지 않은 글 (O3). 세션을 옮기거나 새로 고쳐도 남게 sessionStorage에 둔다
// (이 브라우저 탭에서만, 닫으면 지워진다). 저장소를 못 쓰는 창에서는 메모리에만

const PREFIX = 'moida:code:';
const desks = new Map<string, CodeDesk>();
const listeners = new Set<() => void>();

function read(key: string): CodeDesk {
  const held = desks.get(key);
  if (held) return held;
  let desk = EMPTY_DESK;
  try {
    const kept = window.sessionStorage.getItem(PREFIX + key);
    if (kept) desk = { ...EMPTY_DESK, ...(JSON.parse(kept) as CodeDesk) };
  } catch {
    // 못 읽으면 빈 것으로 시작한다
  }
  desks.set(key, desk);
  return desk;
}

function write(key: string, desk: CodeDesk): void {
  desks.set(key, desk);
  try {
    if (desk.notes.length === 0 && Object.keys(desk.drafts).length === 0)
      window.sessionStorage.removeItem(PREFIX + key);
    else window.sessionStorage.setItem(PREFIX + key, JSON.stringify(desk));
  } catch {
    // 자리가 모자라면 메모리에만 남는다
  }
  for (const tell of listeners) tell();
}

function subscribe(tell: () => void): () => void {
  listeners.add(tell);
  return () => listeners.delete(tell);
}

export function useCodeDesk(hubId: string, dir: string) {
  const key = `${hubId}:${dir}`;
  const desk = useSyncExternalStore(
    subscribe,
    () => read(key),
    () => EMPTY_DESK,
  );
  const change = useCallback(
    (next: (desk: CodeDesk) => CodeDesk) => write(key, next(read(key))),
    [key],
  );
  return { desk, change };
}
