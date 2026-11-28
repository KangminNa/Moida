import { draftOf } from '../_task/chat-draft';
import { ChatNewPanel } from './chats/ChatNewPanel';

export const metadata = { title: '새 대화 · Moida', robots: { index: false } };

// 처음 화면은 대화다 (2차 1-5): 입력 하나로 맡기면 맞는 에이전트가 맡는다.
// 콘솔의 "대화로 맡기기"는 ?draft= · ?refs=로 글 · 참조를 채워 연다 (2026-11-28, _task/chat-draft.ts)
export default async function AdminHome({
  searchParams,
}: {
  searchParams: Promise<{ draft?: string; refs?: string }>;
}) {
  const draft = draftOf(await searchParams);
  return <ChatNewPanel key={`${draft.text}|${draft.refs.length}`} draft={draft} />;
}
