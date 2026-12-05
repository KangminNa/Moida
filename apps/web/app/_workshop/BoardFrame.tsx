import type { DragEvent } from 'react';
import { ITEM_KIND_LABELS } from './labels';
import type { Item } from './types';

/** 그림으로 바로 보이는 형식 */
const IMAGE = /^image\/(png|jpeg|gif|webp)$/;

/** 결과물의 마지막 버전을 그릴 그림 주소 (없으면 null: 글 · 시안 · PDF는 글자로) */
export function thumbOf(item: Item): string | null {
  const v = item.versions[0];
  if (!v) return null;
  const file = `/api/room-versions/${v.id}/file`;
  if (v.pages.length > 0) return `${file}?page=1`;
  return v.mime && IMAGE.test(v.mime) ? file : null;
}

// 보드의 프레임 하나 (F안): 마지막 버전의 그림(없으면 이름), 아래에 이름 · vN · AI, 끝내지 않은 댓글 수.
// 누르면 옆 칸에 고르고, 두 번 누르면 연다. 파일을 위에 끌어 오면 "놓으면 새 버전"
export function BoardFrame({
  item,
  open,
  selected,
  target,
  onSelect,
  onOpen,
  onDragOver,
  onDrop,
}: {
  item: Item;
  /** 끝내지 않은 댓글 수 */
  open: number;
  selected: boolean;
  /** 파일을 이 프레임 위로 끌고 있다 */
  target: boolean;
  onSelect: () => void;
  onOpen: () => void;
  onDragOver?: (event: DragEvent) => void;
  onDrop?: (event: DragEvent) => void;
}) {
  const v = item.versions[0];
  const thumb = thumbOf(item);
  const cls = ['board-frame', selected && 'is-sel', target && 'is-target'].filter(Boolean);
  return (
    <figure className={cls.join(' ')} onDragOver={onDragOver} onDrop={onDrop}>
      <button
        type="button"
        className="board-thumb"
        aria-pressed={selected}
        aria-label={`${item.title} 고르기`}
        onClick={onSelect}
        onDoubleClick={onOpen}
      >
        {thumb ? (
          // biome-ignore lint/performance/noImgElement: 서버가 내려 주는 결과물 그림을 그대로 본다
          <img src={thumb} alt="" loading="lazy" />
        ) : (
          <span className="board-paper">
            <small>{ITEM_KIND_LABELS[item.kind]}</small>
            <b>{item.title}</b>
          </span>
        )}
        {open > 0 && (
          <span className="board-pin" title={`끝내지 않은 댓글 ${open}개`}>
            {open}
          </span>
        )}
        {target && <span className="board-dropon">놓으면 새 버전</span>}
      </button>
      <figcaption>
        <b>{item.title}</b>
        {v && <span>v{v.n}</span>}
        {v?.byKind === 'agent' && <span className="board-ai">AI</span>}
      </figcaption>
    </figure>
  );
}
