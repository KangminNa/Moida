import { ModaThread } from './chats/ModaThread';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export const metadata = { title: 'Moda · Moida', robots: { index: false } };

// 콘솔의 첫 화면은 Moda와의 대화다 (2026-12-07 대화 먼저, docs/작업장.md 19.10 · 19.11 · 19.12).
// 콘솔 U4d: 왼쪽 프로젝트 줄, 가운데 고른 프로젝트의 대화들 (ModaThread). 고른 프로젝트는 주소의 ?project=<id>.
// 글 · 참조 · 작업 · 프로젝트를 채워 여는 새 대화는 /admin/chat이다
export default async function ModaHome({
  searchParams,
}: {
  searchParams: Promise<{ project?: string }>;
}) {
  const { project } = await searchParams;
  const projectId = project && UUID.test(project) ? project : null;
  return <ModaThread key={projectId ?? ''} projectId={projectId} />;
}
