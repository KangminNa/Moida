import { WritesPanel } from './WritesPanel';

// 검색 글 일 (docs/검색.md 13b): 질문마다 Moda 에이전트가 쓰는 글의 일. 최근 100개 · 상태 · 실패 까닭
export default function SearchWritesPage() {
  return (
    <section className="console-inner wide" aria-label="글 일">
      <header className="page-head">
        <h1>글 일</h1>
      </header>
      <WritesPanel />
    </section>
  );
}
