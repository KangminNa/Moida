'use client';

import { useState } from 'react';
import type { Quota } from '../../../_search/types';
import { SaveButton } from '../../../_ui/SaveButton';

/** 보낼 본문 (본 version과 함께) */
export type QuotaDraft = Pick<Quota, 'freeTotal' | 'weekly' | 'spaceDaily' | 'version'>;

const FIELDS = [
  ['freeTotal', '무료 글', '가입하면 처음에 받는 글 수 (한 번만)', 10_000],
  ['weekly', '주마다', '무료를 다 쓴 뒤 주마다 받는 글 수 (월요일 0시, 한국 시간)', 1_000],
  ['spaceDaily', '하루 새 글 한도', '모든 사람을 합친 하루 새 글 · 고친 글 수', 100_000],
] as const;

// 횟수 설정 칸. 같은 질문은 이번 주에 한 번만 세고, 글이 없는 검색은 세지 않는다
export function QuotaForm({
  quota,
  busy,
  saved,
  onSubmit,
}: {
  quota: Quota;
  busy: boolean;
  saved: boolean;
  onSubmit: (draft: QuotaDraft) => void;
}) {
  const [values, setValues] = useState({
    freeTotal: quota.freeTotal,
    weekly: quota.weekly,
    spaceDaily: quota.spaceDaily,
  });

  function submit(event: React.FormEvent) {
    event.preventDefault();
    onSubmit({ ...values, version: quota.version });
  }

  return (
    <form className="form" onSubmit={submit}>
      {FIELDS.map(([key, label, hint, max]) => (
        <label className="field" key={key}>
          <span>{label}</span>
          <input
            className="input"
            type="number"
            min={0}
            max={max}
            value={values[key]}
            onChange={(e) => setValues({ ...values, [key]: Number(e.target.value) })}
            required
          />
          <small>{hint}</small>
        </label>
      ))}
      <SaveButton busy={busy} saved={saved} />
    </form>
  );
}
