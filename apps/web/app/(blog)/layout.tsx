import type { ReactNode } from 'react';
import '../_ui/prose.css';

// 공개 화면의 바탕: 소개 · 공개 그래프(/graph) · 회원 화면(/w)
export default function BlogLayout({ children }: { children: ReactNode }) {
  return <div className="blog">{children}</div>;
}
