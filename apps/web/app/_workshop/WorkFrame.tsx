import type { ReactNode } from 'react';
import '../_search/search.css';

// 회원의 작업 화면 틀 (docs/작업장.md 12.8): 머리(내 작업 · 검색 · 내 정보) · 본문. 콘솔 메뉴는 없다.
// 가입 · 로그인은 검색과 같은 회원(메일 코드)이라 검색 화면의 모양을 함께 쓴다
export function WorkFrame({ children }: { children: ReactNode }) {
  return (
    <div className="search-page">
      <header className="search-top">
        <a className="search-brand" href="/w">
          내 작업
        </a>
        <nav className="search-nav" aria-label="메뉴">
          <a href="/search">검색</a>
          <a href="/search/me">내 정보</a>
        </nav>
      </header>
      <main className="search-main">{children}</main>
      <footer className="search-foot">
        <a href="/search/terms">이용약관 · 개인정보처리방침</a>
      </footer>
    </div>
  );
}

/** 로그인하고 돌아올 주소 (회원 가입 · 로그인은 /search/join) */
export function joinPath(back: string): string {
  return `/search/join?return=${encodeURIComponent(back)}`;
}
