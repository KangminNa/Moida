'use client';

import { type FormEvent, useId, useState } from 'react';
import { LINK_KIND_LABELS, LINK_STATE_LABELS } from './labels';

/** 칸의 길이 (서버 LinkInput · ItemLink와 같다) */
const TITLE_MAX = 120;
const URL_MAX = 2000;

/** 보내는 링크 (POST api/rooms/:id/links) */
export type LinkDraft = { title: string; kind: string; url: string; state: string | null };

// 코드 작업의 링크 올리기 (docs/작업장.md 17.3, C-D5): PR · 미리 보기 · 브랜치의 https 주소와 상태.
// 상태가 바뀌면 그 결과물의 새 버전으로 쌓는다 (에이전트는 room_put link). 보낼 본문만 만들고 저장은 패널이 한다
export function LinkForm({
  busy,
  problem,
  onSubmit,
  onClose,
}: {
  busy: boolean;
  problem: string | null;
  onSubmit: (draft: LinkDraft) => Promise<boolean>;
  onClose: () => void;
}) {
  const id = useId();
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState('pull_request');
  const [url, setUrl] = useState('');
  const [state, setState] = useState('open');

  function submit(event: FormEvent) {
    event.preventDefault();
    void onSubmit({ title: title.trim(), kind, url: url.trim(), state: state || null });
  }

  return (
    <form className="panel stack" onSubmit={submit} aria-label="링크 올리기">
      <b>새 링크</b>
      <div className="field">
        <label htmlFor={`${id}-title`}>이름</label>
        <input
          id={`${id}-title`}
          className="input"
          value={title}
          required
          maxLength={TITLE_MAX}
          placeholder="예: 결제 고치기 PR"
          onChange={(e) => setTitle(e.target.value)}
        />
      </div>
      <div className="row">
        <select
          className="input"
          aria-label="종류"
          value={kind}
          onChange={(e) => setKind(e.target.value)}
        >
          {Object.entries(LINK_KIND_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
        <select
          className="input"
          aria-label="상태"
          value={state}
          onChange={(e) => setState(e.target.value)}
        >
          <option value="">상태 없음</option>
          {Object.entries(LINK_STATE_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor={`${id}-url`}>주소</label>
        <input
          id={`${id}-url`}
          className="input"
          type="url"
          value={url}
          required
          maxLength={URL_MAX}
          pattern="https://.*"
          placeholder="https://"
          onChange={(e) => setUrl(e.target.value)}
        />
        <small className="note">https 주소만</small>
      </div>
      {problem && <p className="error">{problem}</p>}
      <div className="row">
        <button type="submit" className="cta" disabled={busy || !title.trim() || !url.trim()}>
          {busy ? '올리는 중' : '올리기'}
        </button>
        <button type="button" className="ghost" disabled={busy} onClick={onClose}>
          닫기
        </button>
      </div>
    </form>
  );
}
