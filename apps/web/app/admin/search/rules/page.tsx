import { RulesPanel } from './RulesPanel';
import { WeightsPanel } from './WeightsPanel';

// 검색 규칙 · 가중치 (docs/검색.md 13장, S2): 질문 읽기의 사전과 점수의 가중치. 바뀌면 검색 결과가 바뀐다.
// 관리자가 쓴 규칙은 바로 쓰이고, AI의 제안은 견주기(검색 › 성적)를 거쳐 관리자가 반영한다 (S4)
export default function SearchRulesPage() {
  return (
    <section className="console-inner wide" aria-label="검색 규칙">
      <header className="page-head">
        <h1>규칙</h1>
      </header>
      <RulesPanel />
      <WeightsPanel />
    </section>
  );
}
