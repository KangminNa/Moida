import { redirect } from 'next/navigation';
import { HomePanel } from './chats/HomePanel';
import { PROJECTS_HREF } from './menu';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const metadata = { title: 'Moida', robots: { index: false } };

// 콘솔의 첫 화면 (2026-12-09 첫 화면 개편): O.D Moida와 검색창 하나 · 오늘 · 최근 대화 (HomePanel). ?q=는 찾기 칸의 글 (2026-12-12)
// 예전 주소 ?project=<id>(U4d의 프로젝트 줄)는 그 프로젝트 화면으로 보낸다
export default async function ModaHome({
  searchParams,
}: {
  searchParams: Promise<{ project?: string; q?: string }>;
}) {
  const { project, q } = await searchParams;
  if (project && UUID.test(project)) redirect(`${PROJECTS_HREF}/${project}`);
  return <HomePanel initialQ={(q ?? '').slice(0, 100)} />;
}
