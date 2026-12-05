import { RoomsPanel } from './RoomsPanel';

export const metadata = { title: '작업 · Moida', robots: { index: false } };

// 작업장의 작업 목록 (docs/작업장.md 12.8): 종류(블로그 · 디자인)와 함께. 새 작업은 종류를 골라 만든다
export default function RoomsPage() {
  return (
    <section className="console-inner narrow" aria-label="작업">
      <RoomsPanel />
    </section>
  );
}
