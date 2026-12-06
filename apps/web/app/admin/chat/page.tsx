import { draftOf } from '../../_task/chat-draft';
import { ChatNewPanel } from '../chats/ChatNewPanel';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const metadata = { title: '새 대화 · Moida', robots: { index: false } };

// 새 대화 (2차 1-5, 콘솔 K1부터 /admin/chat): 입력 하나로 맡기면 Moda 에이전트가 맡는다.
// 콘솔의 "대화로 맡기기"는 ?draft= · ?refs=로 글 · 참조를 채워 연다 (2026-11-28, _task/chat-draft.ts).
// 작업 화면의 "대화로 맡기기"는 ?room=<작업>: 그 대화의 일이 그 작업에서 일한다 (작업장 W1c, chats.room_id).
// 프로젝트 판의 Moda 칸 "새 대화"는 ?project=<프로젝트> (콘솔 K1, chats.project_id)
export default async function NewChat({
  searchParams,
}: {
  searchParams: Promise<{ draft?: string; refs?: string; room?: string; project?: string }>;
}) {
  const asked = await searchParams;
  const draft = draftOf(asked);
  const roomId = asked.room && UUID.test(asked.room) ? asked.room : null;
  const projectId = asked.project && UUID.test(asked.project) ? asked.project : null;
  return (
    <ChatNewPanel
      key={`${draft.text}|${draft.refs.length}|${roomId}|${projectId}`}
      draft={draft}
      roomId={roomId}
      projectId={projectId}
    />
  );
}
