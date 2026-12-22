import { NotesPanel } from './NotesPanel';

export const metadata = { title: '사용법 · Moida', robots: { index: false } };

// 컴퓨터 › 사용법 (V3b 2026-12-22, docs/허브.md 5r장): Moda가 화면을 보며 일할 때 참고하는 앱 · 사이트마다의 글.
// 고른 것은 주소 ?note=<id>. 읽기 · 쓰기는 패널이 한다
export default async function AppNotesPage({
  searchParams,
}: {
  searchParams: Promise<{ note?: string }>;
}) {
  const { note } = await searchParams;
  return (
    <section className="console-inner" aria-label="사용법">
      <NotesPanel picked={note ?? null} />
    </section>
  );
}
