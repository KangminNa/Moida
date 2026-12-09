import { redirect } from 'next/navigation';
import { RecentChats } from './RecentChats';

export const metadata = { title: '대화 · Moida', robots: { index: false } };

// 대화 목록 (2026-12-09 첫 화면의 "모두 보기"). 대화 하나는 /admin/chats/<id>, 예전 주소(?chat=)는 그 대화로 보낸다
export default async function ChatsPage({
  searchParams,
}: {
  searchParams: Promise<{ chat?: string }>;
}) {
  const { chat } = await searchParams;
  if (chat) redirect(`/admin/chats/${encodeURIComponent(chat)}`);
  return (
    <section className="console-inner narrow" aria-label="대화">
      <RecentChats />
    </section>
  );
}
