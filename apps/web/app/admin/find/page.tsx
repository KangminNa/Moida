import { FindPanel } from './FindPanel';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const metadata = { title: '찾기 · Moida', robots: { index: false } };

// 찾기 결과 (2026-12-12): ?id=<찾기>면 그 결과, 없으면 최근 찾기. 첫 화면의 검색창에서 Enter로 온다
export default async function FindPage({
  searchParams,
}: {
  searchParams: Promise<{ id?: string }>;
}) {
  const { id } = await searchParams;
  const found = id && UUID.test(id) ? id : null;
  return <FindPanel key={found ?? 'none'} id={found} />;
}
