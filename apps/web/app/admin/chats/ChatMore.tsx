'use client';

import { type ReactNode, useState } from 'react';

// 대화 머리의 덧붙은 칸 (2026-12-07 폰): 넓은 화면은 머리 줄에 그대로(display: contents),
// 폰은 제목 한 줄 + ⋯만 보이고 누르면 토큰 · 비용 · 모델 · 생각 · 멈춤 · 휴지통이 펼쳐진다 (globals.css .chat-more)
export function ChatMore({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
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
    </>
  );
}
