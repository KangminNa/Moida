import { CollectsPanel } from './CollectsPanel';
import { FeedsPanel } from './FeedsPanel';
import { TopicsPanel } from './TopicsPanel';

// 수집 (docs/검색.md 13e · 17장): 리서처 에이전트가 주제 칸(카테고리 · 지역)마다 매일 새벽 자료를 모으고,
// 자료가 모자란 검색의 요청 글도 모은다. 칸은 AI가 후보로 올리거나 관리자가 더한다.
// 칸마다 공공데이터 API를 붙이면 서버가 매일 03시에 카드로 모은다 (13f, AI 없음)
export default function SearchCollectsPage() {
  return (
    <section className="console-inner wide" aria-label="수집">
      <header className="page-head">
        <h1>수집</h1>
      </header>
      <TopicsPanel />
      <FeedsPanel />
      <CollectsPanel />
    </section>
  );
}
