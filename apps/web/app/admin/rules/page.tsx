import { RulesPanel } from './RulesPanel';

// 규칙 (docs/세션.md 12장): 여러 세션에서 되풀이한 말. 다음 세션의 첫 질문과 Moda의 대화에 붙는다
export default function RulesPage() {
  return (
    <section className="console-inner medium" aria-label="규칙">
      <header className="page-head">
        <h1>규칙</h1>
      </header>
      <RulesPanel />
    </section>
  );
}
