import { DrivePanel } from './DrivePanel';

export const metadata = { title: '파일 · Moida', robots: { index: false } };

// 파일 (D1, 2026-12-11): 폴더 나무 · 파일 · 버전 · 휴지통. 고른 폴더 · 연 파일 · 휴지통은 주소에 둔다
export default async function DrivePage({
  searchParams,
}: {
  searchParams: Promise<{ folder?: string; file?: string; trash?: string }>;
}) {
  const { folder, file, trash } = await searchParams;
  return (
    <section className="console-inner" aria-label="파일">
      <DrivePanel folderId={folder ?? null} fileId={file ?? null} trash={trash === '1'} />
    </section>
  );
}
