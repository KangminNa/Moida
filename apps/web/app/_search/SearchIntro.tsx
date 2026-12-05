import { CADENCE, CATEGORIES, EXAMPLES } from './labels';

// 검색 첫 화면의 소개 (E안): 고르는 말(분류 · 예시는 ?q= 링크) · 어떻게 찾나요 · 메일로 받기.
// 화면에 숫자를 지어내지 않는다 (방문자 수 · 카드 수는 서버가 줄 때 D3에서)

const linkOf = (q: string) => `/search?q=${encodeURIComponent(q)}`;

/** 분류 칩과 예시 질문 */
export function SearchPicks() {
  return (
    <div className="search-picks">
      <nav className="chips" aria-label="분류">
        {CATEGORIES.map((c) => (
          <a key={c} className="chip" href={linkOf(c)}>
            {c}
          </a>
        ))}
      </nav>
      <p className="search-examples">
        <span>이렇게 물어요</span>
        {EXAMPLES.map((e) => (
          <a key={e} href={linkOf(e)}>
            {e}
          </a>
        ))}
      </p>
    </div>
  );
}

const HOW: readonly { tag: string; title: string; body: string }[] = [
  {
    tag: '카드',
    title: '모아 둔 카드에서 찾아요',
    body: '행사 · 여행 · 정책 · 날씨 소식을 날마다 카드로 모아 둬요. 카드마다 출처와 날짜가 있어요.',
  },
  {
    tag: '규칙 · AI 없음',
    title: '규칙으로 고르고 근거를 남겨요',
    body: '질문에 맞는 카드는 정해 둔 규칙과 점수로 골라요. 왜 골랐는지 기록이 남아요.',
  },
  {
    tag: 'Moda',
    title: '모인 카드만으로 글을 써요',
    body: 'Moda 에이전트가 고른 카드만 읽고 한 편의 글로 정리해요. 항목마다 출처를 달아요.',
  },
];

/** 어떻게 찾나요: 카드 · 규칙 · Moda 세 칸 */
export function SearchHow() {
  return (
    <section className="search-how" aria-labelledby="search-how">
      <h2 id="search-how">어떻게 찾나요</h2>
      <ol>
        {HOW.map((h) => (
          <li key={h.tag}>
            <span className="search-tag">{h.tag}</span>
            <h3>{h.title}</h3>
            <p>{h.body}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** 메일로 받기 소개: 구독은 검색 결과 아래에서 한다 */
export function SearchLetterIntro() {
  return (
    <section className="search-letter-intro" aria-labelledby="search-letter-intro">
      <div>
        <h2 id="search-letter-intro">같은 질문은 메일로 받아요</h2>
        <p>
          검색한 질문을 구독하면 회차마다 다시 찾아 새로 모인 카드만 글로 보내 드려요. 메일마다 한
          번에 그만두는 링크가 있어요.
        </p>
      </div>
      <ul className="chips" aria-label="받는 때">
        <li className="chip">{CADENCE.daily}</li>
        <li className="chip">{CADENCE.weekly}</li>
      </ul>
    </section>
  );
}
