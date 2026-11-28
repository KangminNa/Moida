import { GoalPanel } from './GoalPanel';

export const metadata = { title: '목표 · Moida', robots: { index: false } };

// 목표 메뉴. 페이지는 틀만 두고, 읽기·쓰기는 클라이언트 패널이 서버 API로 한다.
// 목표 나무 (스케줄 · 작업이 이어지는 목표). 목표 실행은 2026-11-28에 없앴다: 끝날 때까지 맡기는 일은 대화에서
export default function GoalPage() {
  return (
    <section className="console-inner narrow" aria-label="목표">
      <GoalPanel />
    </section>
  );
}
