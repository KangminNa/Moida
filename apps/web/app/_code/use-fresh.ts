'use client';

import { useEffect, useRef } from 'react';

/** Moda가 일하는 동안 다시 읽는 간격. 파일을 열지 않고 목록만 곁에 둘 때는 천천히 */
const EVERY_MS = 4000;
const SLOW_MS = 15_000;

/**
 * 그 컴퓨터의 파일은 바뀌어도 신호가 없다 (O3): 이 창으로 돌아올 때, Moda가 일하는 동안 몇 초마다, 일이 끝날 때 다시 읽는다.
 * 보이지 않는 창에서는 읽지 않는다
 */
export function useFresh(reload: () => unknown, working: boolean, slow = false): void {
  const latest = useRef(reload);
  useEffect(() => {
    latest.current = reload;
  });
  useEffect(() => {
    const read = () => {
      if (document.visibilityState === 'visible') void latest.current();
    };
    window.addEventListener('focus', read);
    const timer = working ? setInterval(read, slow ? SLOW_MS : EVERY_MS) : null;
    return () => {
      window.removeEventListener('focus', read);
      if (timer) clearInterval(timer);
      if (working) read(); // 일이 끝났다 (화면을 닫는 때면 읽은 값은 버려진다)
    };
  }, [working, slow]);
}
