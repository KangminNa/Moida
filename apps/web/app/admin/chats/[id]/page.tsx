import { ChatScreen } from '../ChatScreen';

export const metadata = { title: '대화 · Moida', robots: { index: false } };

// 대화 하나 (2026-12-09 대화 화면): 머리(뒤로 · 이름 · 프로젝트 줄 · 프로젝트로 열기)와 주고받음 (ChatScreen)
export default async function ChatPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ChatScreen key={id} id={id} />;
}
