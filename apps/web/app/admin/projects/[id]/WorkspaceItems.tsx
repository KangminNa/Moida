'use client';

import Link from 'next/link';
import { when } from '../../../_task/labels';
import { ITEM_KIND_LABELS } from '../../../_workshop/labels';
import type { BoardRoom, ItemBoard, Suggestion } from '../../../_workshop/types';
import { ROOMS_HREF } from '../../menu';
import { type WorkspaceHandoffBody, WorkspaceHandoffForm } from './WorkspaceHandoffForm';

// 작업공간 오른쪽의 결과 칸 (콘솔 K2a · K2b, docs/작업장.md 19.4): 결과물마다 마지막 버전 · 열린 제안,
// 그 자리에서 다른 작업으로 넘기기와 제안 모두 받기 (열린 제안이 하나일 때. 여럿이면 결과물 화면에서 고른다),
// Penpot AI 제안을 본 파일로 적용 (K2c)
export function WorkspaceItems({
  roomId,
  items,
  targets,
  busy,
  onHand,
  onAccept,
  onApply,
}: {
  roomId: string;
  items: ItemBoard['items'];
  targets: readonly BoardRoom[];
  busy: boolean;
  onHand: (body: WorkspaceHandoffBody) => Promise<boolean>;
  onAccept: (suggestion: Suggestion) => void;
  /** AI 제안을 본 파일로 (K2c) */
  onApply: (item: ItemBoard['items'][number]) => void;
}) {
  return (
    <ul className="ws-items">
      {items.map((item) => {
        const last = item.versions[0];
        const open = item.suggestions.length;
        const only = open === 1 ? item.suggestions[0] : null;
        return (
          <li key={item.id}>
            <Link href={`${ROOMS_HREF}/${roomId}?item=${item.id}`}>
              {last?.mime?.startsWith('image/') && (
                // biome-ignore lint/performance/noImgElement: 로그인 쿠키로 받는 버전 파일이라 Next의 이미지 최적화를 거치지 않는다
                <img src={`/api/room-versions/${last.id}/file`} alt="" />
              )}
              <b className="clamp-1">{item.title}</b>
              <small>
                {[
                  ITEM_KIND_LABELS[item.kind],
                  last ? `v${last.n}` : '버전 없음',
                  last ? when(last.createdAt) : null,
                  open > 0 ? `열린 제안 ${open}` : null,
                  last?.review?.verdict ? `검토 ${last.review.verdict}` : null,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </small>
            </Link>
            <div className="row">
              {last?.link && (
                <a
                  className="ghost small"
                  href={last.link.url}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {last.link.kind === 'pull_request' ? 'PR 열기' : '링크 열기'}
                </a>
              )}
              {only && (
                <button
                  type="button"
                  className="small"
                  disabled={busy}
                  onClick={() => onAccept(only)}
                >
                  제안 모두 받기
                </button>
              )}
              {item.aiCopy && (
                <button
                  type="button"
                  className="small"
                  disabled={busy}
                  onClick={() => onApply(item)}
                >
                  AI 제안 · 본 파일로 적용
                </button>
              )}
              {last && (
                <WorkspaceHandoffForm
                  versionId={last.id}
                  targets={targets}
                  busy={busy}
                  onSubmit={onHand}
                />
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}
