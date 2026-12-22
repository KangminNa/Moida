'use client';

import { useEffect, useRef, useState } from 'react';
import { NOTE_MAX } from './code-notes';

/** 줄 아래에 여는 메모 칸 (O3). Enter로 담고 Shift Enter는 줄바꿈, Esc로 닫는다 */
export function NoteForm({
  where,
  onSubmit,
  onClose,
}: {
  where: string;
  onSubmit: (body: string) => void;
  onClose: () => void;
}) {
  const [body, setBody] = useState('');
  const box = useRef<HTMLTextAreaElement>(null);
  // 편집기가 자리를 잡은 뒤에 (그 전에는 아직 화면에 없다)
  useEffect(() => {
    const timer = setTimeout(() => box.current?.focus({ preventScroll: true }), 0);
    return () => clearTimeout(timer);
  }, []);

  function submit() {
    if (body.trim()) onSubmit(body.trim());
  }

  return (
    <form
      className="code-note-form"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <textarea
        ref={box}
        rows={2}
        maxLength={NOTE_MAX}
        value={body}
        placeholder={`${where}을 어떻게 고칠까요?`}
        aria-label={`${where} 메모`}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.stopPropagation();
            onClose();
          } else if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            submit();
          }
        }}
      />
      <span className="row">
        <button type="submit" className="cta small fit" disabled={!body.trim()}>
          담기
        </button>
        <button type="button" className="ghost small" onClick={onClose}>
          닫기
        </button>
      </span>
    </form>
  );
}
