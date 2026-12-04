import type { SearchResult } from './types';

type Hit = SearchResult['cards'][number];

/** 기간 한 줄 (없으면 빈 글자) */
export function period(from: string | null, to: string | null): string {
  if (!from && !to) return '';
  if (from === to || !to) return from ?? '';
  return `${from ?? ''} ~ ${to}`;
}

/** 모은 자료(모집단의 카드): 글의 바탕. 출처는 새 탭, 기록한 검색이면 /api/search/go를 거쳐 누름을 센다 (S4 시범의 신호) */
export function CardHits({
  title,
  cards,
  queryId,
}: {
  title: string;
  cards: readonly Hit[];
  queryId: string | null;
}) {
  if (cards.length === 0) return null;
  return (
    <section className="search-cards" aria-label={title}>
      <h2>
        {title} <span className="search-count">{cards.length}</span>
      </h2>
      <ul>
        {cards.map((c) => (
          <li key={c.id}>
            <span className="search-chip">{c.category}</span>
            <strong>{c.title}</strong>
            {c.line && <p>{c.line}</p>}
            <small>
              {[c.region, period(c.startsOn, c.endsOn)].filter(Boolean).join(' · ')}
              {c.url && (
                <>
                  {' · '}
                  <a
                    href={queryId ? `/api/search/go/${queryId}/${c.id}` : c.url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {c.sourceName ?? '출처'}
                  </a>
                </>
              )}
            </small>
          </li>
        ))}
      </ul>
    </section>
  );
}
