'use client';

import { useState } from 'react';

/** PR 칸: 누르면 제목과 설명을 적는다. 제목은 마지막 커밋의 제목에서 시작한다 */
export function PullForm({
  title: first,
  busy,
  onOpen,
}: {
  title: string;
  busy: string | null;
  onOpen: (title: string, body: string, follow: boolean) => void;
}) {
  const [writing, setWriting] = useState(false);
  const [title, setTitle] = useState(first);
  const [body, setBody] = useState('');
  const [follow, setFollow] = useState(false);
  if (!writing)
    return (
      <button type="button" className="cta small" onClick={() => setWriting(true)}>
        PR 만들기
      </button>
    );
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onOpen(title.trim(), body.trim(), follow);
      }}
    >
      <input
        type="text"
        value={title}
        maxLength={250}
        placeholder="PR 제목"
        aria-label="PR 제목"
        onChange={(e) => setTitle(e.target.value)}
      />
      <textarea
        value={body}
        rows={3}
        maxLength={60000}
        placeholder="설명 (없어도 돼요)"
        aria-label="PR 설명"
        onChange={(e) => setBody(e.target.value)}
      />
      <label title="Moda가 고친 커밋을 앱이 이 PR의 브랜치에 올려요">
        <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />
        CI가 실패하면 Moda가 이어서 고치기
      </label>
      <div className="code-ship-row">
        <button type="submit" className="cta small" disabled={!title.trim() || busy !== null}>
          {busy === 'pull' ? '만드는 중' : 'PR 만들기'}
        </button>
        <button type="button" className="ghost small" onClick={() => setWriting(false)}>
          취소
        </button>
      </div>
    </form>
  );
}
