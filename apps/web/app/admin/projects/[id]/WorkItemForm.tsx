'use client';

import { type FormEvent, useId, useState } from 'react';
import { WORK_ITEM_KIND_LABELS } from '../../../_task/labels';

/** 칸의 한도 (서버 WorkItem의 값과 같다) */
const TITLE_MAX = 200;
const DESCRIPTION_MAX = 4000;
const DONE_WHEN_MAX = 10;

/** 만들 때 보내는 본문 (POST /api/projects/:id/work-items). requestId는 패널이 붙인다 */
export type WorkItemDraft = {
  title: string;
  kind: string;
  description: string;
  doneWhen: string[];
};

// 일감 더하기 (docs/운영.md 13.3 P3): 제목 · 종류 · 설명 · 완료 조건(한 줄에 하나). 단계는 에이전트가 처음 넘길 때 정한다
export function WorkItemForm({
  busy,
  problem,
  onSubmit,
}: {
  busy: boolean;
  problem: string | null;
  onSubmit: (draft: WorkItemDraft) => void;
}) {
  const id = useId();
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState('feature');
  const [description, setDescription] = useState('');
  const [doneWhen, setDoneWhen] = useState('');
  const lines = doneWhen
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l !== '');

  function submit(event: FormEvent) {
    event.preventDefault();
    onSubmit({ title: title.trim(), kind, description: description.trim(), doneWhen: lines });
  }

  return (
    <form className="stack" onSubmit={submit} aria-label="일감 추가">
      <div className="row">
        <input
          className="input"
          aria-label="제목"
          placeholder="제목 (예: 로그인 오류 고치기)"
          value={title}
          maxLength={TITLE_MAX}
          onChange={(e) => setTitle(e.target.value)}
          required
        />
        <select
          className="input"
          aria-label="종류"
          value={kind}
          onChange={(e) => setKind(e.target.value)}
        >
          {Object.entries(WORK_ITEM_KIND_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <label className="field" htmlFor={`${id}-description`}>
        <span className="label-mono">설명</span>
        <textarea
          id={`${id}-description`}
          className="input"
          rows={3}
          value={description}
          maxLength={DESCRIPTION_MAX}
          onChange={(e) => setDescription(e.target.value)}
        />
      </label>
      <label className="field" htmlFor={`${id}-done`}>
        <span className="label-mono">
          완료 조건 · 한 줄에 하나, {DONE_WHEN_MAX}개까지 ({lines.length}/{DONE_WHEN_MAX})
        </span>
        <textarea
          id={`${id}-done`}
          className="input"
          rows={3}
          placeholder="틀린 비밀번호는 401로 답한다"
          value={doneWhen}
          onChange={(e) => setDoneWhen(e.target.value)}
        />
      </label>
      {problem && <p className="error">{problem}</p>}
      <div className="row">
        <button
          type="submit"
          className="cta"
          disabled={busy || title.trim() === '' || lines.length > DONE_WHEN_MAX}
        >
          {busy ? '추가 중…' : '추가'}
        </button>
      </div>
    </form>
  );
}
