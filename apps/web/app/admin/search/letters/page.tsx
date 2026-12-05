import { LettersPanel } from './LettersPanel';

// 구독 메일 (docs/검색.md 13d): 흐름(질문 · 때 · 모양)마다 그날 한 통. 승인을 기다리는 회차 · 보낸 회차
export default function SearchLettersPage() {
  return (
    <section className="console-inner wide" aria-label="구독 메일">
      <header className="page-head">
        <h1>구독 메일</h1>
      </header>
      <LettersPanel />
    </section>
  );
}
