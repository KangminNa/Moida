import { SearchBenchPanel } from './SearchBenchPanel';

// 검색 시험대 (docs/검색.md 13장, S2): 질문을 넣으면 서버가 AI 없이 읽은 결과 · 모집단 · 점수와 근거를 보인다.
// 비공개 카드까지 보고 검색 기록은 남기지 않는다 (GET api/search/plan)
export default function SearchBenchPage() {
  return (
    <section className="console-inner wide" aria-label="검색 시험대">
      <header className="page-head">
        <h1>검색 시험대</h1>
      </header>
      <SearchBenchPanel />
    </section>
  );
}
