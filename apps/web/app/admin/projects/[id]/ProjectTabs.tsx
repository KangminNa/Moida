import type { Project } from '../../../_task/types';
import { PROJECTS_HREF } from '../../menu';
import type { ProjectTab } from './ProjectPanel';

/** 뉴스레터 프로젝트의 탭: 지금 검색 화면을 그대로 쓴다 (주소 유지, docs/작업장.md 17.5) */
const NEWSLETTER_LINKS = [
  { href: '/admin/search/letters', name: '회차' },
  { href: '/admin/search/cards', name: '자료' },
  { href: '/admin/search', name: '품질' },
  { href: '/admin/search/readers', name: '구독자' },
];

// 프로젝트 화면의 탭 줄 (C): 개요 · 작업 · 저장소(저장소 프로젝트) 또는 설정 · 자동화. 뉴스레터는 설정 대신 검색 화면들
export function ProjectTabs({ project, tab }: { project: Project; tab: ProjectTab }) {
  const here = `${PROJECTS_HREF}/${project.id}`;
  const item = (key: ProjectTab, name: string) => (
    <a
      key={key}
      className="section-tab"
      href={key === 'overview' ? here : `${here}?tab=${key}`}
      aria-current={tab === key ? 'page' : undefined}
    >
      {name}
    </a>
  );
  return (
    <nav className="section-tabs" aria-label="프로젝트 탭">
      {item('overview', '개요')}
      {item('rooms', '작업')}
      {project.kind === 'newsletter'
        ? NEWSLETTER_LINKS.map((l) => (
            <a key={l.href} className="section-tab" href={l.href}>
              {l.name}
            </a>
          ))
        : item('setup', project.kind === 'repo' ? '저장소' : '설정')}
      {item('automations', '자동화')}
    </nav>
  );
}
