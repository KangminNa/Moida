import { ErrorMarksPanel } from './ErrorMarksPanel';

export const metadata = { title: '오류 · Moida', robots: { index: false } };

// 설정 › 시스템 › 오류 (2026-12-12): 서버가 모은 오류와 Moda의 고치기 PR.
export default function ErrorMarksPage() {
  return (
    <section className="console-inner" aria-label="오류">
      <ErrorMarksPanel />
    </section>
  );
}
