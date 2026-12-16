'use client';

import Link from 'next/link';
import { CHAT_STATE, when } from '../../../_task/labels';
import { useProjectChats } from '../../../_task/live';
import { CHATS_HREF } from '../../menu';

// 프로젝트의 대화 목록 (2026-12-16 R5: 프로젝트 = 대화 목록 + 이어 둔 저장소 + 폴더). 새 대화는 옆 칸의 입력으로 이 프로젝트를 단 채로 연다
export function ProjectChatPanel({ projectId }: { projectId: string }) {
  const chats = useProjectChats(projectId);
  const list = chats.data?.chats ?? null;
  return (
    <section className="stack" aria-labelledby="project-chats-title">
      <header className="work-section-head">
        <h2 id="project-chats-title">대화</h2>
        {list && <small>{list.length}개</small>}
      </header>
      {chats.error && <p className="error">{chats.error}</p>}
      {list === null ? (
        !chats.error && <p className="label-mono loading">불러오는 중…</p>
      ) : list.length === 0 ? (
        <p className="rows-empty">대화 없음</p>
      ) : (
        <ul className="project-chats">
          {list.map((c) => (
            <li key={c.id}>
              <Link href={`${CHATS_HREF}/${c.id}`}>
                <b className="clamp-1">{c.title}</b>
                <small>
                  {[CHAT_STATE[c.state] ?? c.state, when(c.updatedAt)].filter(Boolean).join(' · ')}
                </small>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
