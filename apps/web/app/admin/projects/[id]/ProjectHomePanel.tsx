'use client';

import { useRouter } from 'next/navigation';
import { useProjectChats } from '../../../_task/live';
import { useRoomBoard } from '../../../_workshop/live';
import { ChatNewPanel } from '../../chats/ChatNewPanel';
import { ChatThreadPanel } from '../../chats/ChatThreadPanel';
import { PROJECTS_HREF } from '../../menu';
import { ProjectOutputs } from './ProjectOutputs';
import '../../../_workshop/work.css';

/** 고르는 줄에 보이는 최근 대화 수 */
const SHOWN = 8;

// 프로젝트 첫 탭 (G1, 2026-12-06, docs/작업장.md 19.6, 사용자 "모다한테 말 얘기하면 모다가 알아서 해줘야지"):
// 왼쪽은 이 프로젝트의 Moda 대화 그대로(ChatThreadPanel), 오른쪽은 결과물 한 줄. 작업을 열고 넘기는 것은 Moda가
// (room_open · room_handoff), 사람은 말하고 · 승인하고 · 결과를 본다. 작업 레인은 "작업" 탭에 남는다.
// 고른 대화는 주소 ?chat= (없으면 가장 최근 대화, 대화가 없으면 새 대화), "새 대화"는 ?chat=new
export function ProjectHomePanel({
  projectId,
  chatId,
  open,
}: {
  projectId: string;
  /** 주소의 ?chat= */
  chatId: string | null;
  /** 보관하지 않은 프로젝트인가 (보관했으면 새 대화가 없다) */
  open: boolean;
}) {
  const router = useRouter();
  const chats = useProjectChats(projectId);
  const board = useRoomBoard(projectId);
  const list = chats.data?.chats ?? null;
  const here = `${PROJECTS_HREF}/${projectId}`;
  const go = (id: string) => router.replace(`${here}?chat=${id}`, { scroll: false });
  const picked =
    chatId === 'new' ? null : (list?.find((c) => c.id === chatId)?.id ?? list?.[0]?.id ?? null);

  return (
    <div className="project-home">
      <section className="stack project-chat" aria-label="Moda 대화">
        {list !== null && list.length > 0 && (
          <nav className="row project-chat-pick" aria-label="이 프로젝트의 대화">
            <select
              className="input"
              aria-label="대화 고르기"
              value={picked ?? 'new'}
              onChange={(e) => go(e.target.value)}
            >
              {open && <option value="new">새 대화</option>}
              {list.slice(0, SHOWN).map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title}
                </option>
              ))}
            </select>
            {open && picked !== null && (
              <button type="button" className="ghost small" onClick={() => go('new')}>
                새 대화
              </button>
            )}
          </nav>
        )}
        {chats.error && <p className="error">{chats.error}</p>}
        {list === null ? (
          !chats.error && <p className="label-mono loading">불러오는 중…</p>
        ) : picked ? (
          <ChatThreadPanel key={picked} id={picked} onGone={() => go('new')} />
        ) : open ? (
          <ChatNewPanel projectId={projectId} onStarted={go} />
        ) : (
          <p className="note">보관한 프로젝트예요. 새 대화를 열 수 없어요</p>
        )}
      </section>
      {board.error && <p className="error">{board.error}</p>}
      {board.data ? (
        <ProjectOutputs outputs={board.data.outputs} />
      ) : (
        !board.error && <p className="label-mono loading">불러오는 중…</p>
      )}
    </div>
  );
}
