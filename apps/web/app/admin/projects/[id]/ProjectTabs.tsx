import type { Project } from '../../../_task/types';
import { PROJECTS_HREF } from '../../menu';
import type { ProjectTab } from './ProjectPanel';

// 프로젝트 화면의 탭 줄 (2026-12-16 R5): 대화(첫 탭: 대화 목록 · 폴더) · 자동화 · 설정(저장소 · 훅 · 설명)
export function ProjectTabs({ project, tab }: { project: Project; tab: ProjectTab }) {
  const here = `${PROJECTS_HREF}/${project.id}`;
  const item = (key: ProjectTab, name: string) => (
    <a
      key={key}
      className="section-tab"
      href={key === 'work' ? here : `${here}?tab=${key}`}
      aria-current={tab === key ? 'page' : undefined}
    >
      {name}
    </a>
  );
  return (
    <nav className="section-tabs" aria-label="프로젝트 탭">
      {item('work', '대화')}
      {item('automations', '자동화')}
      {item('setup', '설정')}
    </nav>
  );
}
