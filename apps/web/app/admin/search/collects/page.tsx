import { CollectsPanel } from './CollectsPanel';
import { TopicsPanel } from './TopicsPanel';

// 수집 (docs/검색.md 13e · 17장): 리서처 에이전트가 주제 칸(카테고리 · 지역)마다 매일 새벽 자료를 모으고,
// 자료가 모자란 검색의 요청 글도 모은다. 칸은 AI가 후보로 올리고 관리자가 켠다
export default function SearchCollectsPage() {
  return (
    <section className="console-inner wide" aria-label="수집">
      <header className="page-head">
        <h1>수집</h1>
      </header>
      <TopicsPanel />
      <CollectsPanel />
    </section>
  );
}
