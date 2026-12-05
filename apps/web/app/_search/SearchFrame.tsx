import type { ReactNode } from 'react';
import { Icon } from '../_ui/Icon';
import './search.css';

// 검색 공개 화면의 틀 (docs/검색.md 13b, E안): 늘 어두운 판(.field-dark). 머리(Moida · 지난 글 · 내 정보 또는 로그인 · 가입) · 본문 · 약관 링크.
// 로그인과 가입은 같은 화면(메일 코드 하나)으로 간다
export function SearchFrame({
  signedIn,
  wide = false,
  children,
}: {
  signedIn: boolean;
  /** 첫 화면처럼 칸을 넓게 쓰는 화면 */
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="search-page field-dark">
      <header className="search-top">
        <a className="search-brand" href="/search">
          <MoidaMark />
          Moida
        </a>
        <nav className="search-nav" aria-label="검색 메뉴">
          <a className="search-pill" href="/search/archive">
            지난 글
          </a>
          {signedIn ? (
            <a className="search-pill" href="/search/me">
              내 정보
            </a>
          ) : (
            <>
              <a className="search-pill" href="/search/join">
                로그인
              </a>
              <a className="search-pill on" href="/search/join">
                가입
              </a>
            </>
          )}
        </nav>
      </header>
      <main className={wide ? 'search-main wide' : 'search-main'}>{children}</main>
      <footer className="search-foot">
        <span>© Moida</span>
        <a href="/search/terms">이용약관 · 개인정보처리방침</a>
      </footer>
    </div>
  );
}

/** 표시: 점선 원과 가운데 점 */
function MoidaMark() {
  return (
    <svg className="search-mark" viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="9.5" fill="none" stroke="currentColor" strokeDasharray="2.4 2.6" />
      <circle cx="12" cy="12" r="3" fill="currentColor" />
    </svg>
  );
}

/** 검색창 하나 (GET /search?q=). 자바스크립트 없이도 된다 */
export function SearchBox({ q = '' }: { q?: string }) {
  return (
    <form className="search-box" action="/search" method="get">
      <Icon name="search" />
      <input
        type="search"
        name="q"
        defaultValue={q}
        maxLength={200}
        placeholder="이번 주말 서울 근교 무료 행사"
        aria-label="검색어"
        required
      />
      <button type="submit">찾기</button>
    </form>
  );
}
