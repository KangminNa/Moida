import type { Project } from '../../../_task/types';
import { PROJECTS_HREF } from '../../menu';
import type { ProjectTab } from './ProjectPanel';

// 프로젝트 화면의 탭 줄 (C, 콘솔 K1, G1): Moda(대화 + 결과물, 첫 탭) · 작업(레인) · 저장소(저장소 프로젝트) 또는 설정 · 자동화 · 바깥 연결(docs/바깥연결.md)
export function ProjectTabs({ project, tab }: { project: Project; tab: ProjectTab }) {
  const here = `${PROJECTS_HREF}/${project.id}`;
  const item = (key: ProjectTab, name: string) => (
    <a
      key={key}
      className="section-tab"
      href={key === 'home' ? here : `${here}?tab=${key}`}
      aria-current={tab === key ? 'page' : undefined}
    >
      {name}
    </a>
  );
  return (
    <nav className="section-tabs" aria-label="프로젝트 탭">
      {item('home', 'Moda')}
      {item('board', '작업')}
      {item('setup', project.kind === 'repo' ? '저장소' : '설정')}
      {item('automations', '자동화')}
      {item('service', '바깥 연결')}
    </nav>
  );
}
