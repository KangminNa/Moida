import { RepoProjectsPanel } from './RepoProjectsPanel';

export const metadata = { title: '프로젝트 · Moida', robots: { index: false } };

// 프로젝트 (docs/운영.md 13.2): 저장소 프로젝트 목록. 앱 프로젝트는 2026-12-05 S9에 앱과 함께 없앴다 (남은 줄은 기록으로 보이고 보관할 수 있다)
export default function ProjectsPage() {
  return (
    <section className="console-inner narrow" aria-label="프로젝트">
      <RepoProjectsPanel />
    </section>
  );
}
