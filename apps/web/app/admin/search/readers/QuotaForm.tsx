'use client';

import { useState } from 'react';
import type { Quota } from '../../../_search/types';
import { SaveButton } from '../../../_ui/SaveButton';

/** 보낼 본문 (본 version과 함께) */
export type QuotaDraft = Quota;

const FIELDS = [
  ['freeTotal', '무료 글', '가입하면 처음에 받는 글 수 (한 번만)', 10_000],
  ['weekly', '주마다', '무료를 다 쓴 뒤 주마다 받는 글 수 (월요일 0시, 한국 시간)', 1_000],
  ['spaceDaily', '하루 새 글 한도', '모든 사람을 합친 하루 새 글 · 고친 글 수', 100_000],
  [
    'subscriptionsMax',
    '사람마다 구독',
    '한 사람이 함께 받을 수 있는 구독 메일 수 (0이면 구독을 받지 않음, 20까지)',
    20,
  ],
  [
    'requestsOpen',
    '사람마다 기다리는 요청',
    '자료가 모자란 검색을 글로 받겠다고 한 뒤 메일을 기다리는 수 (20까지)',
    20,
  ],
  [
    'collectsDaily',
    '하루 수집',
    '리서처 에이전트가 하루에 자료를 모으는 수 (매일 수집 + 요청)',
    1_000,
  ],
] as const;

// 횟수 설정 칸. 같은 질문은 이번 주에 한 번만 세고, 글이 없는 검색은 세지 않는다.
// 자동 보내기를 켜면 서버 검사를 통과한 구독 메일이 승인 없이 간다 (원칙 7의 예외, 2026-12-04)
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
    subscriptionsMax: quota.subscriptionsMax,
    requestsOpen: quota.requestsOpen,
    collectsDaily: quota.collectsDaily,
  });
  const [lettersAuto, setLettersAuto] = useState(quota.lettersAuto);

  function submit(event: React.FormEvent) {
    event.preventDefault();
    onSubmit({ ...values, lettersAuto, version: quota.version });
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
      <label className="check">
        <input
          type="checkbox"
          checked={lettersAuto}
          onChange={() => setLettersAuto(!lettersAuto)}
        />
        구독 메일 자동 보내기
      </label>
      <small className="note">
        켜면 서버 검사를 통과한 회차가 승인 없이 구독한 사람에게 가요 (새 자료가 있을 때만 ·
        메일마다 해지 링크 · 메일 사용량 한도 안). 끄면 검색 › 구독 메일에서 하나씩 승인해요
      </small>
      <SaveButton busy={busy} saved={saved} />
    </form>
  );
}
