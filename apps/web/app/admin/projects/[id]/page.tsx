import { ProjectPanel, type ProjectTab } from './ProjectPanel';

export const metadata = { title: '프로젝트 · Moida', robots: { index: false } };

const TABS: readonly ProjectTab[] = ['work', 'automations', 'setup'];

// 프로젝트 하나 (2026-12-16 R5): 탭 대화(대화 목록 · 새 대화 · 폴더 · 자동화 줄) · 자동화 · 설정.
// 읽기 · 쓰기는 패널이 한다
export default async function ProjectPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { id } = await params;
  const { tab } = await searchParams;
  return (
    <section className="console-inner project-page" aria-label="프로젝트">
      <ProjectPanel id={id} tab={TABS.find((t) => t === tab) ?? 'work'} />
    </section>
  );
}
