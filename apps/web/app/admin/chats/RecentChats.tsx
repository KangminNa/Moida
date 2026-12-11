'use client';

import Link from 'next/link';
import { ago } from '../../_lib/time-ago';
import { CHAT_NEEDS_ME, CHAT_STATE } from '../../_task/labels';
import { useChats, useProjects } from '../../_task/live';
import { CHATS_HREF } from '../menu';

// 최근 대화 (2026-12-09 첫 화면): 제목 · 상태 한 줄 · 프로젝트로 열었으면 "프로젝트" 표 · 지난 시간.
// limit이 있으면 첫 화면의 몇 줄과 "모두 보기", 없으면 대화 목록 화면(/admin/chats)
export function RecentChats({ limit }: { limit?: number }) {
  const chats = useChats();
  const projects = useProjects();
  const names = new Map((projects.data?.items ?? []).map((p) => [p.id, p.name]));
  const all = chats.data?.chats ?? null;
  const rows = all && limit ? all.slice(0, limit) : all;

  return (
    <section className="home-section" aria-labelledby="recent-title">
      <header className="home-section-head">
        <h2 id="recent-title">{limit ? '최근 대화' : '대화'}</h2>
        <span className="row">
          {limit && all && all.length > limit && <Link href={CHATS_HREF}>모두 보기</Link>}
          <Link href={`${CHATS_HREF}/trash`}>휴지통</Link>
        </span>
      </header>
      {chats.error && <p className="error">{chats.error}</p>}
      {rows === null ? (
        !chats.error && <p className="label-mono loading">불러오는 중…</p>
      ) : rows.length === 0 ? (
        <p className="rows-empty">아직 대화 없음</p>
      ) : (
        <ul className="home-chats">
          {rows.map((c) => (
            <li key={c.id}>
              <Link href={`${CHATS_HREF}/${c.id}`}>
                <span className="home-chat-main">
                  <b className="clamp-1">{c.title}</b>
                  <small className="clamp-1">
                    {CHAT_NEEDS_ME.includes(c.state) && <span className="dot" aria-hidden="true" />}
                    {[CHAT_STATE[c.state] ?? c.state, c.agentName].filter(Boolean).join(' · ')}
                  </small>
                </span>
                {c.projectId && (
                  <span className="home-badge" title={names.get(c.projectId) ?? undefined}>
                    프로젝트
                  </span>
                )}
                <time dateTime={c.updatedAt}>{ago(c.updatedAt)}</time>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
