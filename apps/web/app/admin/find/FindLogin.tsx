'use client';

import Link from 'next/link';
import type { WebFindResult } from '../../_task/types';
import { Icon } from '../../_ui/Icon';
import { BROWSER_HREF } from '../menu';

/** 로그인이 필요한 곳의 호스트 (서버와 같이 소문자 · www. 뺌) */
export function loginHostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
}

// 로그인이 필요한 곳 (2026-12-12): 에이전트는 로그인하지 않는다 (원칙 8). 관리자가 서버 브라우저에서 로그인하고
// "로그인했어요"를 누르면 그 곳만 로그인을 실어 읽는 이어 묻기가 된다 (읽기만, 그 호스트의 쿠키만)
export function FindLogin({
  sources,
  canFollow,
  busy,
  onFollow,
}: {
  sources: WebFindResult['sources'];
  canFollow: boolean;
  busy: boolean;
  onFollow: (hosts: string[]) => void;
}) {
  const walls = sources.flatMap((s) => {
    const host = s.loginUrl ? loginHostOf(s.loginUrl) : null;
    return s.loginUrl && host ? [{ name: s.name, url: s.loginUrl, host }] : [];
  });
  if (walls.length === 0) return null;
  const hosts = [...new Set(walls.map((w) => w.host))];
  return (
    <section className="find-login">
      <h2>
        <Icon name="lock" />
        로그인이 필요한 곳
      </h2>
      <ul>
        {walls.map((w) => (
          <li key={w.url}>
            <span className="clamp-1">{w.name}</span>
            <Link className="ghost" href={`${BROWSER_HREF}?url=${encodeURIComponent(w.url)}`}>
              서버 브라우저에서 로그인
            </Link>
          </li>
        ))}
      </ul>
      {canFollow && (
        <button type="button" className="cta" disabled={busy} onClick={() => onFollow(hosts)}>
          로그인했어요 · 이어서 찾기
        </button>
      )}
      <p className="note">로그인한 곳도 읽기만 해요. 비밀번호는 서버 브라우저 화면에만 넣어요</p>
    </section>
  );
}
