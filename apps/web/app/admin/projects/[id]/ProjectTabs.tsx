import type { Project } from '../../../_task/types';
import { PROJECTS_HREF } from '../../menu';
import type { ProjectTab } from './ProjectPanel';

// 프로젝트 화면의 탭 줄 (C, 콘솔 K1): 판 · 저장소(저장소 프로젝트) 또는 설정 · 자동화. 개요 · 작업은 판으로 합쳤다
export function ProjectTabs({ project, tab }: { project: Project; tab: ProjectTab }) {
  const here = `${PROJECTS_HREF}/${project.id}`;
  const item = (key: ProjectTab, name: string) => (
    <a
      key={key}
      className="section-tab"
      href={key === 'board' ? here : `${here}?tab=${key}`}
      aria-current={tab === key ? 'page' : undefined}
    >
      {name}
    </a>
  );
  return (
    <nav className="section-tabs" aria-label="프로젝트 탭">
      {item('board', '작업공간')}
      {item('setup', project.kind === 'repo' ? '저장소' : '설정')}
      {item('automations', '자동화')}
    </nav>
  );
}
