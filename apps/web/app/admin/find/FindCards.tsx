'use client';

import { api } from '../../_lib/client-api';
import { useLiveValue } from '../../_lib/use-live';
import type { ReadShot, WebFindCard, WebFindResult } from '../../_task/types';
import { Icon } from '../../_ui/Icon';
import { BROWSER_HREF } from '../menu';

/** 확인한 곳 → 화면 문구 */
const VERIFIED: Readonly<Record<WebFindCard['verified'], string>> = {
  source: '원문에서 확인',
  reviews: '후기로 확인',
};

/** 주소의 이름 부분 (그림이 없을 때 자리에) */
function hostOf(url: string): string {
  return URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, '') : url;
}

// 에이전트가 읽은 화면 그림 (browser-tabs, 7일). 바뀌지 않으므로 신호 없이 한 번만 읽는다
function CardShot({ readId, url }: { readId: string | null; url: string }) {
  const shot = useLiveValue<ReadShot | null>(
    `read-shot:${readId ?? 'none'}`,
    async () =>
      readId
        ? api<ReadShot>('GET', `/api/p/browser-tabs/reads/${readId}/shot`)
        : { ok: true as const, data: null },
    null,
  );
  if (shot.data)
    return (
      // biome-ignore lint/performance/noImgElement: 에이전트가 읽은 화면 그림(data 주소)이라 Next의 이미지 최적화를 거치지 않는다
      <img
        className="find-shot"
        src={`data:${shot.data.mime};base64,${shot.data.image}`}
        alt=""
        loading="lazy"
      />
    );
  return (
    <div className="find-shot none" aria-hidden="true">
      {hostOf(url)}
    </div>
  );
}

/** 조건에 맞는 곳 하나 */
function FindCardView({
  card,
  busy,
  onScrap,
}: {
  card: WebFindCard;
  busy: boolean;
  onScrap: (card: WebFindCard) => void;
}) {
  return (
    <article className="find-card">
      <CardShot readId={card.readId} url={card.url} />
      <div>
        <p className="find-src">
          <span className="find-tag">{card.source}</span>
          <b className="clamp-1">{hostOf(card.url)}</b>
          <small>{VERIFIED[card.verified]}</small>
        </p>
        <h3>{card.title}</h3>
        {card.facts.length > 0 && (
          <div className="find-facts">
            {card.facts.map((f) => (
              <span key={f.label}>
                {f.label} <b>{f.value}</b>
              </span>
            ))}
          </div>
        )}
        {card.why && (
          <p className="find-why">
            <b>맞는 까닭</b> · {card.why}
          </p>
        )}
        <div className="find-acts">
          <a className="ghost" href={`${BROWSER_HREF}?url=${encodeURIComponent(card.url)}`}>
            <Icon name="site" />
            서버 브라우저로 열기
          </a>
          <a className="ghost" href={card.url} target="_blank" rel="noopener noreferrer">
            새 탭
          </a>
          <button type="button" className="ghost" disabled={busy} onClick={() => onScrap(card)}>
            스크랩
          </button>
        </div>
      </div>
    </article>
  );
}

// 결과의 카드 · 뺀 것 · 넓혀 보기 (2026-12-12). 찾는 동안에는 끝에 빈 카드 하나를 둔다
export function FindCards({
  result,
  running,
  busy,
  onScrap,
  onRelax,
}: {
  result: WebFindResult | null;
  running: boolean;
  busy: boolean;
  onScrap: (card: WebFindCard) => void;
  onRelax: (text: string) => void;
}) {
  const cards = result?.cards ?? [];
  const dropped = result?.dropped ?? [];
  const relax = result?.relax ?? [];
  return (
    <>
      {cards.map((card) => (
        <FindCardView key={card.url} card={card} busy={busy} onScrap={onScrap} />
      ))}
      {running && <div className="find-skel" aria-hidden="true" />}
      {!running && cards.length === 0 && <p className="rows-empty">조건에 맞는 곳 없음</p>}
      {dropped.length > 0 && (
        <details className="find-dropped">
          <summary>조건에 안 맞아 뺀 것 · {dropped.length}곳</summary>
          <ul>
            {dropped.map((d) => (
              <li key={d.url}>
                <a href={d.url} target="_blank" rel="noopener noreferrer">
                  {d.title}
                </a>{' '}
                <span>· {d.reason}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {!running && relax.length > 0 && (
        <div className="find-relax">
          <small>넓혀서 다시 찾기</small>
          {relax.map((text) => (
            <button key={text} type="button" disabled={busy} onClick={() => onRelax(text)}>
              {text}
            </button>
          ))}
        </div>
      )}
    </>
  );
}
