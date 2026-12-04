import { CardsPanel } from './CardsPanel';

// 검색 카드 (docs/검색.md 13장, S2): 바깥 자료 한 장씩. 내용은 고치지 않고(새 카드로 바꾼다) 공개 여부만 바꾼다
export default function SearchCardsPage() {
  return (
    <section className="console-inner wide" aria-label="검색 카드">
      <header className="page-head">
        <h1>카드</h1>
      </header>
      <CardsPanel />
    </section>
  );
}
