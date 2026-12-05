'use client';

import { type FormEvent, useState } from 'react';
import { SaveButton } from '../_ui/SaveButton';

/** 제목 · 첫 문단 길이 (서버 Publish.SUBJECT_MAX · INTRO_MAX) */
const SUBJECT_MAX = 120;
const INTRO_MAX = 1000;

/** 새 발행 계획 (W4c): 글 · 카드뉴스의 버전 하나 · 메일 제목 · 첫 문단. 보낼 흐름은 관리자가 승인할 때 고른다 */
export function PublishForm({
  targets,
  busy,
  saved,
  problem,
  onSubmit,
}: {
  /** 보낼 수 있는 버전 (글 · 카드뉴스, 최신이 앞) */
  targets: readonly { label: string; versionId: string }[];
  busy: boolean;
  saved: boolean;
  problem: string | null;
  onSubmit: (plan: { itemVersionId: string; subject: string; intro: string }) => void;
}) {
  const [target, setTarget] = useState(targets[0]?.versionId ?? '');
  const [subject, setSubject] = useState('');
  const [intro, setIntro] = useState('');
  const title = subject.trim();

  function submit(event: FormEvent) {
    event.preventDefault();
    onSubmit({ itemVersionId: target, subject: title, intro: intro.trim() });
  }

  if (targets.length === 0) return <p className="rows-empty">보낼 글 · 카드뉴스 없음</p>;
  return (
    <form className="stack" onSubmit={submit} aria-label="구독 메일로 보내기">
      <select
        className="input"
        value={target}
        aria-label="보낼 버전"
        onChange={(e) => setTarget(e.target.value)}
      >
        {targets.map((t) => (
          <option key={t.versionId} value={t.versionId}>
            {t.label}
          </option>
        ))}
      </select>
      <input
        className="input"
        value={subject}
        maxLength={SUBJECT_MAX}
        placeholder="메일 제목"
        aria-label="메일 제목"
        onChange={(e) => setSubject(e.target.value)}
      />
      <textarea
        className="input"
        rows={3}
        value={intro}
        maxLength={INTRO_MAX}
        placeholder="첫 문단 (없어도 돼요)"
        aria-label="첫 문단"
        onChange={(e) => setIntro(e.target.value)}
      />
      <div className="row">
        <small className="grow">관리자가 보낼 구독 흐름을 고르고 승인하면 한 번 보내요</small>
        <SaveButton
          busy={busy}
          saved={saved}
          label="발행 계획 올리기"
          disabled={title === '' || target === ''}
        />
      </div>
      {problem && <p className="error">{problem}</p>}
    </form>
  );
}
