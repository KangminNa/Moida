'use client';

import { type ReactNode, useEffect, useRef, useState } from 'react';

// 대화 머리의 ⋯ 메뉴 (2026-12-07 폰, 2026-12-18 모든 폭): 머리는 한 줄(이름 · 상태 · 멈추기)만 두고
// 토큰 · 비용 · 자동화 · 멈춤 기준 · 휴지통으로는 누르면 떠 있는 층으로 펼친다 (globals.css .chat-more).
// 바깥을 누르거나 Esc면 닫힌다
export function ChatMore({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
  return (
    <span className="chat-more-wrap" ref={box}>
      <button
        type="button"
        className="ghost small chat-more-toggle"
        aria-expanded={open}
        aria-label="대화 설정"
        onClick={() => setOpen((v) => !v)}
      >
        ⋯
      </button>
      <div className={open ? 'chat-more open' : 'chat-more'}>{children}</div>
    </span>
  );
}
