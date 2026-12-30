'use client';

import { useCallback, useEffect, useRef, useState } from 'react';

/** 맨 아래에서 이만큼 떨어져 있어도 맨 아래로 본다 (px) */
const SLACK = 160;

// 대화의 내리기 (2026-12-10 채팅 UX): 맨 아래를 보고 있을 때만 새 말 · 쓰는 중인 답을 따라 내린다.
// 위로 올려 읽는 중이면 끌어내리지 않고 "새 메시지"를 띄운다. 맨 아래는 대화 끝의 빈 표시(ref)로 안다
export function useFollowBottom(change: string) {
  const [mark, setMark] = useState<HTMLElement | null>(null);
  const atBottom = useRef(true);
  const [unseen, setUnseen] = useState(false);

  useEffect(() => {
    if (!mark || typeof IntersectionObserver === 'undefined') return;
    const watch = new IntersectionObserver(
      ([entry]) => {
        atBottom.current = entry?.isIntersecting ?? true;
        if (atBottom.current) setUnseen(false);
      },
      { rootMargin: `0px 0px ${SLACK}px 0px` },
    );
    watch.observe(mark);
    return () => watch.disconnect();
  }, [mark]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: 대화의 모양(change)이 바뀔 때만
  useEffect(() => {
    if (!mark) return;
    if (atBottom.current) mark.scrollIntoView({ block: 'end' });
    else setUnseen(true);
  }, [change, mark]);

  const jump = useCallback(() => {
    mark?.scrollIntoView({ block: 'end', behavior: 'smooth' });
    setUnseen(false);
  }, [mark]);

  /** 위에 지난 대화가 늦게 그려졌을 때: 맨 아래를 보고 있었으면 그 자리를 지킨다 */
  const settle = useCallback(() => {
    if (atBottom.current) mark?.scrollIntoView({ block: 'end' });
  }, [mark]);

  return { ref: setMark, unseen, jump, settle };
}
