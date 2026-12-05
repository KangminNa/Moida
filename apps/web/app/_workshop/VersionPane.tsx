'use client';

import { type MouseEvent, useRef, useState } from 'react';
import { CommentsBox } from './CommentsBox';
import { type Anchor, anchorOf, pointIn, quoteOf } from './comment-anchor';
import type { Comment, ItemVersion } from './types';
import { VersionView } from './VersionView';

/** 핀을 꽂을 수 있는 버전: 그림 · HTML 시안 */
const PINNABLE = /^(image\/(png|jpeg|gif|webp)|text\/html)$/;

// 버전 하나와 그 댓글 (docs/작업장.md 13.5, W2b). 그림 · 시안은 "핀 남기기"를 켜고 누른 자리(0~1 비율)에,
// 글은 고른 글자를 인용해 댓글을 단다. 열린 댓글의 핀은 번호 점으로 그 자리에 보인다
export function VersionPane({
  roomId,
  version,
  title,
  comments,
  canComment,
  mayResolve,
  reload,
}: {
  roomId: string;
  version: ItemVersion;
  title: string;
  /** 이 버전의 댓글 */
  comments: readonly Comment[];
  canComment: boolean;
  mayResolve: (comment: Comment) => boolean;
  reload: () => unknown;
}) {
  const box = useRef<HTMLDivElement>(null);
  const [pinning, setPinning] = useState(false);
  const [anchor, setAnchor] = useState<Anchor | null>(null);
  const [selected, setSelected] = useState<Anchor | null>(null);
  const pinnable = version.body === null && PINNABLE.test(version.mime ?? '');
  const pins = comments.flatMap((c) => {
    const at = c.resolved ? null : anchorOf(c.anchor);
    return at && 'x' in at ? [{ id: c.id, ...at }] : [];
  });
  const pinNo = (c: Comment) => {
    const at = pins.findIndex((p) => p.id === c.id);
    return at < 0 ? null : at + 1;
  };

  function pin(event: MouseEvent<HTMLButtonElement>) {
    const at = pointIn(event.currentTarget.getBoundingClientRect(), event.clientX, event.clientY);
    if (!at) return;
    setAnchor(at);
    setPinning(false);
  }

  /** 글에서 고른 글자 (이 버전 안의 것만) */
  function select() {
    const picked = window.getSelection();
    const inside =
      picked && picked.rangeCount > 0 && box.current?.contains(picked.anchorNode ?? null);
    setSelected(inside ? quoteOf(picked.toString()) : null);
  }

  return (
    <>
      {canComment && pinnable && (
        <div className="row">
          <button
            type="button"
            className="ghost small"
            aria-pressed={pinning}
            onClick={() => setPinning((p) => !p)}
          >
            {pinning ? '누를 자리를 고르세요' : '핀 남기기'}
          </button>
        </div>
      )}
      {/* biome-ignore lint/a11y/noStaticElementInteractions: 글자 고르기는 마우스 · 터치로만 하고, 인용 단추가 따로 있다 */}
      <div
        ref={box}
        className="pin-board"
        onMouseUp={version.body !== null ? select : undefined}
        onTouchEnd={version.body !== null ? select : undefined}
      >
        <VersionView version={version} title={title} />
        {pins.map((p, n) => (
          <span key={p.id} className="pin" style={{ left: `${p.x * 100}%`, top: `${p.y * 100}%` }}>
            {n + 1}
          </span>
        ))}
        {anchor && 'x' in anchor && (
          <span
            className="pin pending"
            style={{ left: `${anchor.x * 100}%`, top: `${anchor.y * 100}%` }}
          >
            +
          </span>
        )}
        {pinning && (
          <button type="button" className="pin-layer" aria-label="핀 자리 고르기" onClick={pin} />
        )}
      </div>
      {canComment && selected && (
        <div className="row">
          <button
            type="button"
            className="ghost small"
            onClick={() => {
              setAnchor(selected);
              setSelected(null);
            }}
          >
            고른 글 인용해 댓글
          </button>
        </div>
      )}
      <CommentsBox
        roomId={roomId}
        comments={comments}
        itemVersionId={version.id}
        canComment={canComment}
        mayResolve={mayResolve}
        reload={reload}
        anchor={anchor}
        onAnchorClear={() => setAnchor(null)}
        pinNo={pinNo}
      />
    </>
  );
}
