'use client';

import type { WebFind } from '../../_task/types';

/** 접힌 차례에 보이는 카드 수 */
const CARDS_SHOWN = 6;

// 이어 묻기의 앞 차례 (2026-12-12): 첫 찾기부터 접어서 보인다. 펼치면 그 차례의 요약과 카드 제목 (원본은 새 탭)
export function FindEarlier({ earlier }: { earlier: WebFind['earlier'] }) {
  if (earlier.length === 0) return null;
  return (
    <ol className="find-turns">
      {earlier.map((turn, i) => {
        const cards = turn.result?.cards ?? [];
        return (
          <li key={turn.id}>
            <details className="find-turn">
              <summary>
                <span className="find-turn-n">{i + 1}</span>
                <b className="clamp-1">{turn.q}</b>
                <small>{turn.done ? `${cards.length}곳` : '멈춤'}</small>
              </summary>
              {turn.result?.summary && <p>{turn.result.summary}</p>}
              {cards.length > 0 && (
                <ul>
                  {cards.slice(0, CARDS_SHOWN).map((c) => (
                    <li key={c.url}>
                      <a href={c.url} target="_blank" rel="noopener noreferrer">
                        {c.title}
                      </a>
                    </li>
                  ))}
                  {cards.length > CARDS_SHOWN && <li>그 밖 {cards.length - CARDS_SHOWN}곳</li>}
                </ul>
              )}
            </details>
          </li>
        );
      })}
    </ol>
  );
}
