import { RepoProjectsPanel } from './RepoProjectsPanel';

export const metadata = { title: '프로젝트 · Moida', robots: { index: false } };

// 프로젝트 목록 (2026-12-07부터 독의 둘째 화면, K1(2026-12-06)에는 콘솔의 첫 화면 /admin)
export default function ProjectsPage() {
  return (
    <section className="console-inner narrow" aria-label="프로젝트">
      <RepoProjectsPanel />
    </section>
  );
}
