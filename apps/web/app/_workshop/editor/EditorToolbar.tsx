'use client';

import type { Editor } from '@tiptap/react';
import { useEffect, useReducer } from 'react';

/** 단추 하나: 이름 · 켜졌는지 · 누르면 */
const TOOLS: readonly {
  label: string;
  on: (e: Editor) => boolean;
  run: (e: Editor) => void;
}[] = [
  {
    label: '제목',
    on: (e) => e.isActive('heading', { level: 2 }),
    run: (e) => e.chain().focus().toggleHeading({ level: 2 }).run(),
  },
  {
    label: '굵게',
    on: (e) => e.isActive('bold'),
    run: (e) => e.chain().focus().toggleBold().run(),
  },
  {
    label: '기울임',
    on: (e) => e.isActive('italic'),
    run: (e) => e.chain().focus().toggleItalic().run(),
  },
  {
    label: '목록',
    on: (e) => e.isActive('bulletList'),
    run: (e) => e.chain().focus().toggleBulletList().run(),
  },
  {
    label: '인용',
    on: (e) => e.isActive('blockquote'),
    run: (e) => e.chain().focus().toggleBlockquote().run(),
  },
];

// 글 편집기의 도구 줄 (F안): 제목 · 굵게 · 기울임 · 목록 · 인용. 글이 md 버전으로 남으니 md로 옮겨지는 것만 둔다.
// 커서가 움직이면 켜진 단추를 다시 그린다
export function EditorToolbar({ editor }: { editor: Editor }) {
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    editor.on('transaction', redraw);
    return () => {
      editor.off('transaction', redraw);
    };
  }, [editor]);
  return (
    <div className="edit-tools" role="toolbar" aria-label="글 꾸미기">
      {TOOLS.map((t) => (
        <button
          key={t.label}
          type="button"
          className="edit-tool"
          aria-pressed={t.on(editor)}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => t.run(editor)}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}
