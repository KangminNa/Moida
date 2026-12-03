import { AppsPanel } from './AppsPanel';

export const metadata = { title: '프로젝트 · Moida', robots: { index: false } };

// 프로젝트 (docs/운영.md 13.2, 스토어 1-5의 내 앱을 넓혔다): 앱 프로젝트 카드와 저장소 프로젝트. 페이지는 틀만 두고 읽기 · 쓰기는 패널이 한다.
export default function StorePage() {
  return (
    <section className="console-inner narrow" aria-label="프로젝트">
      <AppsPanel />
    </section>
  );
}
