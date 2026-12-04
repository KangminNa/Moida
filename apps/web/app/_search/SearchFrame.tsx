import type { ReactNode } from 'react';
import './search.css';

// 검색 공개 화면의 틀 (docs/검색.md 13b): 머리(검색 · 지난 글 · 내 정보 또는 가입) · 본문 · 약관 링크
export function SearchFrame({ signedIn, children }: { signedIn: boolean; children: ReactNode }) {
  return (
    <div className="search-page">
      <header className="search-top">
        <a className="search-brand" href="/search">
          검색
        </a>
        <nav className="search-nav" aria-label="검색 메뉴">
          {signedIn ? (
            <>
              <a href="/search/archive">지난 글</a>
              <a href="/search/me">내 정보</a>
            </>
          ) : (
            <a href="/search/join">가입 · 로그인</a>
          )}
        </nav>
      </header>
      <main className="search-main">{children}</main>
      <footer className="search-foot">
        <a href="/search/terms">이용약관 · 개인정보처리방침</a>
      </footer>
    </div>
  );
}

/** 검색창 하나 (GET /search?q=). 자바스크립트 없이도 된다 */
export function SearchBox({ q = '' }: { q?: string }) {
  return (
    <form className="search-box" action="/search" method="get">
      <input
        className="input"
        type="search"
        name="q"
        defaultValue={q}
        maxLength={200}
        placeholder="이번 주 서울 전시, 판교 채용 설명회…"
        aria-label="검색어"
        required
      />
      <button className="cta" type="submit">
        검색
      </button>
    </form>
  );
}
