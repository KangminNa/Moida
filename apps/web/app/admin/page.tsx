import { ModaThread } from './chats/ModaThread';

export const metadata = { title: 'Moda · Moida', robots: { index: false } };

// 콘솔의 첫 화면은 Moda와의 대화다 (2026-12-07 대화 먼저, docs/작업장.md 19.10 · 19.11. K1(2026-12-06)에는 프로젝트 목록).
// 콘솔 U4a: 대화 목록 없이 가장 최근에 움직인 대화를 펼치고, 지난 대화는 위에 구분선으로 잇는다 (ModaThread).
// 글 · 참조 · 작업 · 프로젝트를 채워 여는 새 대화는 /admin/chat이다
export default function ModaHome() {
  return <ModaThread />;
}
