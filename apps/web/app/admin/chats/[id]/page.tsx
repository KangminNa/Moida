import { ModaThread } from '../ModaThread';

export const metadata = { title: '대화 · Moida', robots: { index: false } };

// 대화 하나 (2차 1-5): 콘솔 U4a부터 그 대화를 펼친 Moda 화면 (ModaThread, 지난 대화는 위에 구분선)
export default async function ChatPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ModaThread key={id} initial={id} />;
}
