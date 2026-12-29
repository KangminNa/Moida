'use client';

import type { PageShot } from '../../_hub/types';
import { NewTabLink } from '../../_ui/NewTabLink';
import { shotPairs, shotTroubles } from './shot-pairs';
import './shots.css';

// 이 회차에 찍은 화면의 고치기 전 · 고친 뒤 (docs/허브.md 5d-3장). 누르면 새 탭에서 크게 본다
export function ChatShots({
  shots,
  from,
  until,
}: {
  shots: readonly PageShot[];
  from: string;
  until: string | null;
}) {
  const pairs = shotPairs(shots, from, until);
  if (pairs.length === 0) return null;
  const blocked = Math.max(...pairs.map((p) => (p.after ?? p.before)?.blocked ?? 0));
  return (
    <section className="chat-shots" aria-label="고치기 전과 고친 뒤 화면">
      {pairs.map((p) => (
        <div key={`${p.path} ${p.width}`} className="shot-pair">
          <p className="note">
            {p.path} · {p.width < 600 ? '휴대폰' : '컴퓨터'} {p.width}
          </p>
          <div>
            <Shot shot={p.before} side="고치기 전" note={p.after?.note ?? null} />
            <Shot shot={p.after} side="고친 뒤" note={null} />
          </div>
        </div>
      ))}
      {blocked > 0 && (
        <p className="note">인터넷에서 받는 글꼴 · 그림 {blocked}개는 빠져 보일 수 있어요</p>
      )}
    </section>
  );
}

function Shot({ shot, side, note }: { shot: PageShot | null; side: string; note: string | null }) {
  const troubles = shot ? shotTroubles(shot, note) : [];
  return (
    <figure>
      <figcaption>
        <b>{side}</b>
        {shot && (
          <span className={troubles.length ? 'bad' : undefined}>
            {troubles.join(' · ') || '문제 없음'}
          </span>
        )}
      </figcaption>
      {shot ? (
        <NewTabLink href={`/api/page-shots/${shot.id}/image`}>
          <img
            src={`/api/page-shots/${shot.id}/image`}
            alt={`${side} ${shot.path} ${shot.width}`}
            width={shot.width}
            height={shot.height}
            loading="lazy"
          />
        </NewTabLink>
      ) : (
        <p className="shot-none">아직 찍지 않았어요</p>
      )}
    </figure>
  );
}
