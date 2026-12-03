import { ProjectPanel } from './ProjectPanel';

export const metadata = { title: '프로젝트 · Moida', robots: { index: false } };

// 프로젝트 하나 (docs/운영.md 13.2): 이름 · 설명 · 스택 · 명령 · 배포 · 지도. 읽기 · 쓰기는 패널이 한다
export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <section className="console-inner narrow" aria-label="프로젝트">
      <ProjectPanel id={id} />
    </section>
  );
}
