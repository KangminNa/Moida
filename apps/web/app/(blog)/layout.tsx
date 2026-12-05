import type { ReactNode } from 'react';
import '../_ui/prose.css';

// 공개 화면의 바탕: 검색(/search)과 공개 그래프(/graph). 앱 · 스토어 화면은 2026-12-05 S9에 없앴다
export default function BlogLayout({ children }: { children: ReactNode }) {
  return <div className="blog">{children}</div>;
}
