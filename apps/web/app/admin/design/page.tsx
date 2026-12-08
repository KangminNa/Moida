import { DesignPanel } from './DesignPanel';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const metadata = { title: 'Penpot · Moida', robots: { index: false } };

// Penpot 화면 (콘솔 U4c 2026-12-07, docs/작업장.md 19.11): 왼쪽 디자인 파일 목록, 가운데 Penpot 편집기, 오른쪽 Moda 칸.
// 고른 파일은 주소의 ?file=<결과물 id>라 새로 고쳐도 · 뒤로 가도 그대로다.
// 대화의 작업 카드는 ?room=<작업 id>&copy=1로 연다: 그 작업의 파일(AI 사본이 있는 것 먼저)을 AI 사본으로 (2026-12-08)
export default async function DesignWindow({
  searchParams,
}: {
  searchParams: Promise<{ file?: string; room?: string; copy?: string }>;
}) {
  const { file, room, copy } = await searchParams;
  return (
    <DesignPanel
      fileId={file && UUID.test(file) ? file : null}
      roomId={room && UUID.test(room) ? room : null}
      copy={copy === '1'}
    />
  );
}
