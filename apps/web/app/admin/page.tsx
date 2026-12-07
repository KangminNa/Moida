import NewChat from './chat/page';

export const metadata = { title: 'Moda · Moida', robots: { index: false } };

// 콘솔의 첫 화면은 Moda와의 새 대화다 (2026-12-07 대화 먼저, docs/작업장.md 19.8. K1(2026-12-06)에는 프로젝트 목록).
// 새 대화 화면(/admin/chat)과 같은 것을 그린다: 주소의 ?draft= · ?refs= · ?room= · ?project=도 그대로 받는다.
// 프로젝트를 새로 열지, 있는 것을 다시 쓸지는 대화에서 Moda가 정한다
export default NewChat;
