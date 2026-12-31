import { useEffect } from 'react';
import { api } from '../_lib/client-api';
import type { Notification } from '../_platform/types';

// 화면에서 이미 본 알림 (2026-12-31, docs/허브.md 5p-9): 그 대화를 띄워 놓고 있으면 읽음으로 돌리고, 알림 창도 띄우지 않는다.
// 대화를 띄운 채 자리를 비웠을 수 있어, 읽음은 사람이 방금까지 손댄 화면에서만 한다. 그래야 휴대폰으로 간다

const TOUCHED_MS = 60_000;
const LOOK_MS = 1_000;
const TOUCHES = ['pointermove', 'pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
let touched = Date.now();

/** 그 주소의 내용이 지금 화면에 보이는가 (대화는 data-shows에 자기 주소를 적는다) */
export function isShown(link: string | null): boolean {
  if (!link || document.visibilityState !== 'visible') return false;
  if (link === window.location.pathname) return true;
  const found = document.querySelector(`[data-shows="${CSS.escape(link)}"]`);
  return found !== null && found.getClientRects().length > 0;
}

/** 사람이 방금까지 이 화면을 쓰고 있었나 */
const inHand = () => Date.now() - touched < TOUCHED_MS;

/** 서비스 워커가 알림을 띄우기 전에 묻는다: 이미 보이는 내용인가 */
function answerWorker(event: MessageEvent): void {
  const { type, link } = (event.data ?? {}) as { type?: string; link?: string };
  if (type !== 'moida:shown') return;
  event.ports[0]?.postMessage(isShown(link ?? null) && (document.hasFocus() || inHand()));
}

/** 화면에 보이는 알림을 읽음으로 돌린다 */
export function useSeenNotices(
  items: readonly Notification[] | undefined,
  reload: () => Promise<unknown>,
): void {
  useEffect(() => {
    const touch = () => {
      touched = Date.now();
    };
    for (const name of TOUCHES) window.addEventListener(name, touch, { passive: true });
    navigator.serviceWorker?.addEventListener('message', answerWorker);
    return () => {
      for (const name of TOUCHES) window.removeEventListener(name, touch);
      navigator.serviceWorker?.removeEventListener('message', answerWorker);
    };
  }, []);

  useEffect(() => {
    const unread = items?.filter((n) => !n.read && n.link) ?? [];
    if (unread.length === 0) return;
    const timer = setInterval(async () => {
      if (!inHand()) return;
      const ids = unread.filter((n) => isShown(n.link)).map((n) => n.id);
      if (ids.length === 0) return;
      clearInterval(timer); // 목록을 다시 읽으면 새로 본다
      await api('POST', '/api/notifications/read', { ids });
      await reload();
    }, LOOK_MS);
    return () => clearInterval(timer);
  }, [items, reload]);
}
