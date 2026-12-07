import { DesignPanel } from './DesignPanel';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const metadata = { title: 'Penpot · Moida', robots: { index: false } };

// Penpot 화면 (콘솔 U4c 2026-12-07, docs/작업장.md 19.11): 왼쪽 디자인 파일 목록, 가운데 Penpot 편집기, 오른쪽 Moda 칸.
// 고른 파일은 주소의 ?file=<결과물 id>라 새로 고쳐도 · 뒤로 가도 그대로다
export default async function DesignWindow({
  searchParams,
}: {
  searchParams: Promise<{ file?: string }>;
}) {
  const { file } = await searchParams;
  return <DesignPanel fileId={file && UUID.test(file) ? file : null} />;
}
