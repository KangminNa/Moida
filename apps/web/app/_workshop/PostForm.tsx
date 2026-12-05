'use client';

import { type FormEvent, useId, useState } from 'react';

/** 글 본문의 길이 (서버 PostInput · WriteInput과 같다) */
const TITLE_MAX = 120;
const BODY_MAX = 200_000;
const NOTE_MAX = 300;

/** 보내는 글: 새 글이면 제목 · 본문, 새 버전이면 본문 · 바꾼 제목 · 메모 */
export type PostDraft = { title: string; body: string; note: string };

// 마크다운 글 쓰기 (블로그 작업): 새 글과 새 버전(저장 = 새 버전) 함께. 보낼 본문만 만들고 저장은 패널이 한다
export function PostForm({
  start,
  withNote,
  busy,
  problem,
  onSubmit,
  onClose,
}: {
  /** 처음 값 (새 버전이면 지금 버전의 제목 · 본문) */
  start: { title: string; body: string };
  /** 새 버전이면 메모 칸을 둔다 */
  withNote: boolean;
  busy: boolean;
  problem: string | null;
  onSubmit: (draft: PostDraft) => Promise<boolean>;
  onClose: () => void;
}) {
  const id = useId();
  const [title, setTitle] = useState(start.title);
  const [body, setBody] = useState(start.body);
  const [note, setNote] = useState('');

  function submit(event: FormEvent) {
    event.preventDefault();
    void onSubmit({ title: title.trim(), body, note: note.trim() });
  }

  return (
    <form className="panel stack" onSubmit={submit} aria-label={withNote ? '새 버전' : '새 글'}>
      <div className="field">
        <label htmlFor={`${id}-title`}>제목</label>
        <input
          id={`${id}-title`}
          className="input"
          value={title}
          required
          maxLength={TITLE_MAX}
          onChange={(e) => setTitle(e.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor={`${id}-body`}>본문 (마크다운)</label>
        <textarea
          id={`${id}-body`}
          className="input mono"
          rows={16}
          value={body}
          required
          maxLength={BODY_MAX}
          onChange={(e) => setBody(e.target.value)}
        />
      </div>
      {withNote && (
        <div className="field">
          <label htmlFor={`${id}-note`}>바꾼 것</label>
          <input
            id={`${id}-note`}
            className="input"
            value={note}
            maxLength={NOTE_MAX}
            placeholder="예: 첫 문단을 줄임"
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
      )}
      {problem && <p className="error">{problem}</p>}
      <div className="row">
        <button type="submit" className="cta" disabled={busy || !title.trim() || !body.trim()}>
          {busy ? '저장 중' : withNote ? '새 버전 저장' : '글 저장'}
        </button>
        <button type="button" className="ghost" disabled={busy} onClick={onClose}>
          닫기
        </button>
      </div>
    </form>
  );
}
