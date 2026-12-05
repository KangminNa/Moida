import { TemplatePanel } from './TemplatePanel';

export const metadata = { title: '템플릿 · Moida', robots: { index: false } };

// 템플릿 하나 (작업장 W4a, docs/작업장.md 15.1): 마지막 버전 · 버전들 · 회고의 제안. 읽기 · 쓰기는 패널이 한다
export default async function TemplatePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <section className="console-inner narrow" aria-label="템플릿">
      <TemplatePanel id={id} />
    </section>
  );
}
