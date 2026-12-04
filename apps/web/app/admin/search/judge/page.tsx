import { JudgePanel } from './JudgePanel';

// 검색 판정 (docs/검색.md 6.2 · 13c, S4): 질문마다 위 카드에 0 · 1 · 2를 매기고(관리자 판정이 AI 판정보다 앞선다),
// 판정한 질문을 골든 질문(꼭 나올 카드 · 나오면 안 될 카드)으로 남긴다. 견주기는 이 둘로 지금 규칙과 견준다
export default function SearchJudgePage() {
  return (
    <section className="console-inner wide" aria-label="검색 판정">
      <header className="page-head">
        <h1>판정</h1>
      </header>
      <JudgePanel />
    </section>
  );
}
