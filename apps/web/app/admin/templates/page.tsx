import { TemplatesPanel } from './TemplatesPanel';

export const metadata = { title: '템플릿 · Moida', robots: { index: false } };

// 템플릿 목록 (작업장 W4a, docs/작업장.md 15.1): 글 · 카드뉴스 · 화면. 새 템플릿은 종류를 골라 만든다
export default function TemplatesPage() {
  return (
    <section className="console-inner narrow" aria-label="템플릿">
      <TemplatesPanel />
    </section>
  );
}
