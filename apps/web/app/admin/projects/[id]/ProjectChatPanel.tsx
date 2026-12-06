'use client';

import Link from 'next/link';
import { CHAT_STATE, when } from '../../../_task/labels';
import { useProjectChats } from '../../../_task/live';
import { CHAT_HREF, CHATS_HREF } from '../../menu';

/** Moda 칸에 보이는 대화 수 */
const SHOWN = 3;

// 프로젝트 판의 Moda 칸 (콘솔 K1, docs/작업장.md 19장): 이 프로젝트의 최근 대화와 새 대화.
// 새 대화는 이 프로젝트를 단 채로 연다 (/admin/chat?project=, chats.project_id)
export function ProjectChatPanel({ projectId, open }: { projectId: string; open: boolean }) {
  const chats = useProjectChats(projectId);
  const list = chats.data?.chats.slice(0, SHOWN) ?? null;
  return (
    <aside className="panel stack board-moda" aria-label="Moda 에이전트">
      <header className="row">
        <b>Moda 에이전트</b>
        {open && (
          <Link className="cta small" href={`${CHAT_HREF}?project=${projectId}`}>
            새 대화
          </Link>
        )}
      </header>
      {chats.error && <p className="error">{chats.error}</p>}
      {list === null ? (
        !chats.error && <p className="label-mono loading">불러오는 중…</p>
      ) : list.length === 0 ? (
        <p className="rows-empty">대화 없음</p>
      ) : (
        <ul className="board-chats">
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
    </aside>
  );
}
