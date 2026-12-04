import { LoopPanel } from './LoopPanel';
import { TrialsPanel } from './TrialsPanel';

// 검색 성적 (docs/검색.md 13c, S4): 지난 7일 지표와 오늘의 발전 루프(판정 · 제안 · 도움 세기),
// 규칙 · 가중치 바꾸기의 견주기 · 시범 결과. 반영은 관리자가 누른다
export default function SearchLoopPage() {
  return (
    <section className="console-inner wide" aria-label="검색 성적">
      <header className="page-head">
        <h1>성적</h1>
      </header>
      <LoopPanel />
      <TrialsPanel />
    </section>
  );
}
