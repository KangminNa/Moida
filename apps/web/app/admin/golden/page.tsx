import { GoldenPanel } from './GoldenPanel';

// 골든 과제 (Moda 2 S4a, docs/운영.md 6장): 내가 맡겨 한 번에 통과한 일을 같은 지시로 다시 돌려 pass^k를 잰다
export default function GoldenPage() {
  return (
    <section className="console-inner wide" aria-label="골든 과제">
      <header className="page-head">
        <h1>골든 과제</h1>
      </header>
      <GoldenPanel />
    </section>
  );
}
