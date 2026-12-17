import { HubsPanel } from './HubsPanel';

export const metadata = { title: '컴퓨터 · Moida', robots: { index: false } };

// 컴퓨터 (H1, 독 H1d 2026-12-17): 허브 앱을 깐 컴퓨터들. 고른 컴퓨터는 주소 ?hub=<id>. 읽기 · 쓰기는 패널이 한다
export default async function HubsPage({
  searchParams,
}: {
  searchParams: Promise<{ hub?: string }>;
}) {
  const { hub } = await searchParams;
  return (
    <section className="console-inner" aria-label="컴퓨터">
      <HubsPanel picked={hub ?? null} />
    </section>
  );
}
