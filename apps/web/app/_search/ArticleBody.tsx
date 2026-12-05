import { period } from './CardHits';
import type { Article } from './types';

/** 한국어 글을 1분에 읽는 글자 수 (어림) */
const CHARS_PER_MIN = 500;

/** 글 하나: 제목 · 한 문단 · 한눈에 · 항목(카드마다 출처) · 함께 볼 것 · 짧게 */
export function ArticleBody({ article }: { article: Article }) {
  const b = article.body;
  const source = new Map(article.sources.map((s) => [s.cardId, s]));
  const text = [b.title, b.lead, ...b.glance, ...b.items.flatMap((i) => [i.title, ...i.lines])];
  const minutes = Math.max(1, Math.round(text.join('').length / CHARS_PER_MIN));
  return (
    <article className="search-article">
      <header>
        <span className="search-tag">AI로 정리한 글 · {minutes}분</span>
        <h1>{b.title}</h1>
        <small>
          {new Date(article.createdAt).toLocaleDateString('ko-KR', { timeZone: 'Asia/Seoul' })}
          {article.revised && ' · 바뀐 자료로 고친 글'}
        </small>
      </header>
      <p className="search-lead">{b.lead}</p>
      {b.glance.length > 0 && (
        <section aria-label="한눈에">
          <h2>한눈에</h2>
          <ul>
            {b.glance.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </section>
      )}
      {b.items.map((item) => {
        const s = source.get(item.cardId);
        return (
          <section className="search-item" key={item.cardId}>
            <h3>{item.title}</h3>
            {item.lines.map((line) => (
              <p key={line}>{line}</p>
            ))}
            {s && (
              <small>
                {period(s.startsOn, s.endsOn)}
                {s.url && (
                  <>
                    {s.startsOn ? ' · ' : ''}
                    <a href={s.url} target="_blank" rel="noopener noreferrer">
                      {s.sourceName ?? '출처'}
                    </a>
                  </>
                )}
              </small>
            )}
          </section>
        );
      })}
      {b.related.length > 0 && (
        <section aria-label="함께 볼 것">
          <h2>함께 볼 것</h2>
          <ul>
            {b.related.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </section>
      )}
      {b.brief.length > 0 && (
        <section className="search-brief" aria-label="짧게">
          <h2>짧게</h2>
          <ul>
            {b.brief.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </section>
      )}
    </article>
  );
}
