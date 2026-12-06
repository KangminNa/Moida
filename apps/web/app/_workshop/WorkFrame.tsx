import type { ReactNode } from 'react';
import './work.css';

// 회원의 작업 화면 틀 (docs/작업장.md 12.8, F안): 머리(내 작업 · 내 정보) · 본문 · 약관 링크. 콘솔 메뉴는 없다.
// 테마 B 그대로(밝기 설정을 따른다). 가입 · 로그인은 /w/signin (메일 코드, 2026-12-06 전에는 /search/join)
export function WorkFrame({
  children,
  signedIn = true,
}: {
  children: ReactNode;
  /** 가입 · 로그인 화면은 내 정보 칩을 숨긴다 */
  signedIn?: boolean;
}) {
  return (
    <div className="work-page">
      <header className="work-top">
        <a className="work-brand" href="/w">
          <svg className="work-mark" viewBox="0 0 24 24" aria-hidden="true">
            <circle
              cx="12"
              cy="12"
              r="9.5"
              fill="none"
              stroke="currentColor"
              strokeDasharray="2.4 2.6"
            />
            <circle cx="12" cy="12" r="3" fill="currentColor" />
          </svg>
          내 작업
        </a>
        {signedIn && (
          <nav className="chips" aria-label="메뉴">
            <a className="chip" href="/w/me">
              내 정보
            </a>
          </nav>
        )}
      </header>
      <main className="work-main">{children}</main>
      <footer className="work-foot">
        <a href="/w/terms">이용약관 · 개인정보처리방침</a>
      </footer>
    </div>
  );
}

/** 로그인하고 돌아올 주소 (회원 가입 · 로그인은 /w/signin) */
export function joinPath(back: string): string {
  return `/w/signin?return=${encodeURIComponent(back)}`;
}
