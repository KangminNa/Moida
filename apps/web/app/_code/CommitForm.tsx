'use client';

import { useState } from 'react';
import type { CodeChange } from '../_hub/types';
import type { Action } from '../_lib/use-action';

/** 커밋 칸: 메시지와 넣을 파일 (처음에는 모두) */
export function CommitForm({
  files,
  unsaved,
  blocked,
  act,
  onCommit,
}: {
  files: readonly CodeChange[];
  /** 저장하지 않은 글이 있는 파일 수 */
  unsaved: number;
  blocked: boolean;
  act: Action;
  onCommit: (message: string, paths: string[]) => unknown;
}) {
  const [message, setMessage] = useState('');
  /** 뺀 파일. 새로 바뀐 파일은 넣은 것으로 시작한다 */
  const [left, setLeft] = useState<ReadonlySet<string>>(new Set());
  const paths = files.map((f) => f.path).filter((path) => !left.has(path));

  function toggle(path: string) {
    const next = new Set(left);
    if (!next.delete(path)) next.add(path);
    setLeft(next);
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onCommit(message.trim(), paths);
      }}
    >
      <textarea
        value={message}
        rows={2}
        maxLength={5000}
        placeholder="커밋 메시지"
        aria-label="커밋 메시지"
        onChange={(e) => setMessage(e.target.value)}
      />
      <details>
        <summary>
          파일 {paths.length}개{left.size > 0 && ` (전체 ${files.length}개)`}
        </summary>
        <ul>
          {files.map((f) => (
            <li key={f.path}>
              <label title={f.path}>
                <input
                  type="checkbox"
                  checked={!left.has(f.path)}
                  onChange={() => toggle(f.path)}
                />
                <span className="clamp-1">{f.path.split('/').at(-1)}</span>
              </label>
            </li>
          ))}
        </ul>
      </details>
      {unsaved > 0 && <p className="note">저장하지 않은 글은 들어가지 않아요 ({unsaved}개)</p>}
      <button
        type="submit"
        className="cta small"
        disabled={!message.trim() || paths.length === 0 || blocked || act.busy !== null}
      >
        {act.busy === 'commit' ? '커밋하는 중' : '커밋'}
      </button>
    </form>
  );
}
