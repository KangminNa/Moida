'use client';

import { type DragEvent, useEffect, useState } from 'react';
import { BoardFrame } from './BoardFrame';
import { carriesFiles, filesOf } from './board-drop';
import type { Comment, Item } from './types';

/** 붙여넣기를 가로채지 않는 곳: 글을 쓰는 칸 */
function typing(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
  );
}

// 결과물 보드의 판 (F안): 결과물마다 프레임 한 장. 쓸 수 있으면 파일을 끌어 놓거나 그림을 붙여 넣는다
// (빈 곳이면 새 결과물, 프레임 위면 그 결과물에 묻는다). 붙여넣기는 글 칸 밖에서만 받는다
export function BoardStage({
  items,
  comments,
  selected,
  hint,
  canDrop,
  onSelect,
  onOpen,
  onFiles,
}: {
  items: readonly Item[];
  comments: readonly Comment[];
  selected: string | null;
  hint: string;
  /** 끌어 놓기 · 붙여넣기를 받는가 (편집 권한 · 보관하지 않은 작업) */
  canDrop: boolean;
  onSelect: (itemId: string | null) => void;
  onOpen: (itemId: string) => void;
  /** 받은 파일. target은 놓은 프레임 (붙여넣기면 고른 결과물, 빈 곳이면 null) */
  onFiles: (files: File[], target: Item | null) => void;
}) {
  const [over, setOver] = useState(false);
  const [target, setTarget] = useState<string | null>(null);

  useEffect(() => {
    if (!canDrop) return;
    const paste = (event: ClipboardEvent) => {
      if (typing(event.target)) return;
      const files = filesOf(event.clipboardData);
      if (files.length === 0) return;
      event.preventDefault();
      onFiles(files, items.find((it) => it.id === selected) ?? null);
    };
    document.addEventListener('paste', paste);
    return () => document.removeEventListener('paste', paste);
  }, [canDrop, items, selected, onFiles]);

  const openOf = (item: Item) => {
    const ids = new Set(item.versions.map((v) => v.id));
    return comments.filter((c) => !c.resolved && c.itemVersionId && ids.has(c.itemVersionId))
      .length;
  };
  const enter = (event: DragEvent) => {
    if (!canDrop || !carriesFiles(event.dataTransfer)) return;
    event.preventDefault();
    setOver(true);
  };
  const drop = (event: DragEvent, item: Item | null) => {
    if (!canDrop) return;
    event.preventDefault();
    event.stopPropagation();
    setOver(false);
    setTarget(null);
    const files = filesOf(event.dataTransfer);
    if (files.length > 0) onFiles(files, item);
  };

  return (
    <section
      className="board-stage"
      aria-label="결과물"
      onDragOver={(e) => {
        enter(e);
        if (!(e.target as HTMLElement).closest('.board-frame')) setTarget(null);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setOver(false);
          setTarget(null);
        }
      }}
      onDrop={(e) => drop(e, null)}
    >
      <p className="board-hint">{hint}</p>
      {items.length === 0 ? (
        <p className="board-empty">
          {canDrop ? '결과물 없음. 파일을 끌어 놓거나 그림을 붙여 넣어요' : '결과물 없음'}
        </p>
      ) : (
        <div className="board-frames">
          {items.map((it) => (
            <BoardFrame
              key={it.id}
              item={it}
              open={openOf(it)}
              selected={it.id === selected}
              target={it.id === target}
              onSelect={() => onSelect(it.id === selected ? null : it.id)}
              onOpen={() => onOpen(it.id)}
              onDragOver={(e) => {
                enter(e);
                if (canDrop) setTarget(it.id);
              }}
              onDrop={(e) => drop(e, it)}
            />
          ))}
        </div>
      )}
      {over && target === null && <div className="board-over">놓으면 새 결과물</div>}
    </section>
  );
}
