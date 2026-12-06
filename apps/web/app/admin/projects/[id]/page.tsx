import { ProjectPanel, type ProjectTab } from './ProjectPanel';

export const metadata = { title: '프로젝트 · Moida', robots: { index: false } };

const TABS: readonly ProjectTab[] = ['board', 'setup', 'automations'];

// 프로젝트 하나 (docs/운영.md 13.2 · 작업장.md 17.5 · 19장 K1): 탭 판(작업 레인 · Moda 칸) · 저장소/설정(?tab=setup) · 자동화(?tab=automations).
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
    <section className="console-inner" aria-label="프로젝트">
      <ProjectPanel id={id} tab={TABS.find((t) => t === tab) ?? 'board'} />
    </section>
  );
}
