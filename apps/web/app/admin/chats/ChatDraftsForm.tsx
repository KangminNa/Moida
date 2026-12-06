'use client';

import type { ChatTurn } from '../../_task/types';
import { ROOMS_HREF } from '../menu';

type Drafts = NonNullable<ChatTurn['drafts']>;
type Draft = Drafts['drafts'][number];

/** 고른 시안을 다음 회차의 메시지로 (관리자의 말이라 대표가 그 시안을 출발점으로 다음 단계를 맡긴다) */
export function draftMessage(drafts: Drafts, index: number): string {
  const d = drafts.drafts[index];
  if (!d) return '';
  const where = d.roomVersionId
    ? `Penpot 시안 버전 ${d.roomVersionId}, 작업 ${d.roomId}, ${d.name}`
    : `결과물 ${d.outputId}, ${d.name}`;
  return [
    `시안 ${index + 1} "${d.title}"으로 진행해요 (${where})`,
    `고른 것: ${drafts.summary}`,
    '이 시안을 기준으로 다음 단계를 맡겨 주세요.',
  ].join('\n');
}

const file = (id: string, query: string) => `/api/outputs/${id}/file?${query}`;

/** 시안의 큰 그림: HTML 시안은 찍은 데스크톱 그림, Penpot 시안(G3)은 그 그림 버전 */
const shotOf = (d: Draft): string | null =>
  d.roomVersionId
    ? `/api/room-versions/${d.roomVersionId}/file`
    : d.desktop
      ? file(d.desktop, 'inline=1')
      : null;

/** 열기: HTML 시안은 격리한 화면(view=1), Penpot 시안은 그 작업 화면의 결과물 (Penpot 열기 · 버전은 거기서) */
const openOf = (d: Draft): string =>
  d.roomVersionId ? `${ROOMS_HREF}/${d.roomId}?item=${d.itemId}` : file(d.outputId ?? '', 'view=1');

// 시안 고르기 카드 (P4, docs/운영.md 13.4): 대표가 낸 동작하는 HTML 시안이나 Penpot 보드 그림(G3) 2~3벌. 시안마다 러너가 찍은 데스크톱 · 폰 그림,
// "열기"는 시안을 격리한 화면으로 연다(결과물 메뉴의 열기와 같은 view=1). 고르면 패널이 일감에 고른 시안을 적고
// (디자인 단계였으면 다음 단계로) 고른 것을 다음 회차의 메시지로 보낸다. 보낸 뒤 회차가 늘면 이 카드는 사라진다
export function ChatDraftsForm({
  drafts,
  busy,
  onPick,
}: {
  drafts: Drafts;
  busy: boolean;
  onPick: (draft: Draft, message: string) => void;
}) {
  return (
    <section className="panel result-card drafts-card" aria-label="시안 고르기">
      <header>
        <h2 className="sec-title flat">시안 고르기</h2>
        <small>{drafts.summary}</small>
      </header>
      <ol className="drafts-list">
        {drafts.drafts.map((d, i) => (
          <li key={d.roomVersionId ?? d.outputId} className="drafts-item">
            <div className="drafts-shots">
              {shotOf(d) ? (
                <img
                  className="drafts-desktop"
                  src={shotOf(d) ?? undefined}
                  alt={`시안 ${i + 1} 데스크톱 화면`}
                  loading="lazy"
                />
              ) : (
                <span className="drafts-empty">찍은 그림 없음</span>
              )}
              {d.phone && (
                <img
                  className="drafts-phone"
                  src={file(d.phone, 'inline=1')}
                  alt={`시안 ${i + 1} 폰 화면`}
                  loading="lazy"
                />
              )}
            </div>
            <div className="drafts-body">
              <b>
                {i + 1}. {d.title}
              </b>
              {d.note && <small>{d.note}</small>}
            </div>
            <div className="row">
              {d.roomVersionId ? (
                <a className="ghost small" href={openOf(d)}>
                  열기
                </a>
              ) : (
                <a
                  className="ghost small"
                  href={openOf(d)}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  열기
                </a>
              )}
              <button
                type="button"
                className="cta small"
                disabled={busy}
                onClick={() => onPick(d, draftMessage(drafts, i))}
              >
                이 시안으로
              </button>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
