'use client';

import { useEffect, useRef } from 'react';

/**
 * ms마다 run을 부른다 (on이 false면 멈춤). 변경 신호(/api/stream)가 없는 공개 화면이 서버의 일이 끝나기를 기다릴 때 쓴다
 * (검색 글 일, docs/검색.md 13b). 마지막 run을 부르므로 화면이 다시 그려져도 타이머를 새로 걸지 않는다
 */
export function useEvery(ms: number, run: () => unknown, on = true): void {
  const latest = useRef(run);
  useEffect(() => {
    latest.current = run;
  });
  useEffect(() => {
    if (!on) return;
    const timer = setInterval(() => void latest.current(), ms);
    return () => clearInterval(timer);
  }, [ms, on]);
}
