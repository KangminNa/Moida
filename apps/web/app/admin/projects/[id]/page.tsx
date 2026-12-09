import { ProjectPanel, type ProjectTab } from './ProjectPanel';

export const metadata = { title: '프로젝트 · Moida', robots: { index: false } };

const TABS: readonly ProjectTab[] = ['work', 'automations', 'service', 'setup'];

// 프로젝트 하나 (작업장.md 19장, 2026-12-09 프로젝트 화면): 탭 작업(흐름 · 작업 카드 · 자동화 · Moda 칸, 고른 작업은 ?room=) · 자동화 · API · 설정.
// 읽기 · 쓰기는 패널이 한다
export default async function ProjectPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string; room?: string }>;
}) {
  const { id } = await params;
  const { tab, room } = await searchParams;
  return (
    <section className="console-inner project-page" aria-label="프로젝트">
      <ProjectPanel id={id} tab={TABS.find((t) => t === tab) ?? 'work'} roomId={room ?? null} />
    </section>
  );
}
