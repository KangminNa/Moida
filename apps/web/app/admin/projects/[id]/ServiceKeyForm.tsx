'use client';

import { type FormEvent, useState } from 'react';
import type { ServiceKey } from '../../../_task/types';

/** 서버 ServiceKey의 한도: 이름 · 한 달 예산(USD) · 동시에 도는 요청 · 기다릴 수 있는 요청 */
const LABEL_MAX = 40;
const BUDGET_MAX_USD = 1000;
const CONCURRENCY_MAX = 3;
const QUEUE_MAX = 500;

/** 보낼 칸 (만들기 · 고치기 같음). 웹훅은 ""이면 떼기 */
export type ServiceKeyChanges = {
  label: string;
  budgetUsd: number;
  webhookUrl: string;
  concurrency: number;
  queueMax: number;
};

// 바깥 연결 키 폼 (docs/바깥연결.md): 이름 · 한 달 예산 · 결과 받을 웹훅 · 동시 수 · 큐 길이.
// 화면은 값만 받고 보내기는 패널이 한다. 칸의 규칙(https · 범위)은 서버가 다시 본다
export function ServiceKeyForm({
  current,
  busy,
  problem,
  onSubmit,
  onCancel,
}: {
  /** 고칠 키. 없으면 새 키 */
  current: ServiceKey | null;
  busy: boolean;
  problem: string | null;
  onSubmit: (changes: ServiceKeyChanges) => void;
  onCancel: () => void;
}) {
  const [label, setLabel] = useState(current?.label ?? '');
  const [budget, setBudget] = useState(String((current?.budgetMicros ?? 10_000_000) / 1_000_000));
  const [webhook, setWebhook] = useState(current?.webhookUrl ?? '');
  const [concurrency, setConcurrency] = useState(String(current?.concurrency ?? 1));
  const [queueMax, setQueueMax] = useState(String(current?.queueMax ?? 100));

  function submit(event: FormEvent) {
    event.preventDefault();
    onSubmit({
      label: label.trim(),
      budgetUsd: Number(budget),
      webhookUrl: webhook.trim(),
      concurrency: Number(concurrency),
      queueMax: Number(queueMax),
    });
  }

  return (
    <form
      className="panel stack"
      onSubmit={submit}
      aria-label={current ? '키 고치기' : '키 만들기'}
    >
      <label className="field">
        <span>이름</span>
        <input
          className="input"
          required
          value={label}
          maxLength={LABEL_MAX}
          placeholder="예: 뉴스레터 서버"
          onChange={(e) => setLabel(e.target.value)}
        />
      </label>
      <label className="field">
        <span>이번 달 예산 (USD)</span>
        <input
          className="input"
          type="number"
          required
          min={0}
          max={BUDGET_MAX_USD}
          step={1}
          value={budget}
          onChange={(e) => setBudget(e.target.value)}
        />
        <small className="note">다 쓰면 새 요청을 받지 않아요. 도는 요청은 끝까지 가요</small>
      </label>
      <label className="field">
        <span>결과 받을 주소 (웹훅, 선택)</span>
        <input
          className="input"
          type="url"
          value={webhook}
          maxLength={500}
          placeholder="https://…"
          onChange={(e) => setWebhook(e.target.value)}
        />
        <small className="note">
          https만. 끝나면 결과 전체를 POST해요. 비우면 GET으로만 읽어요
        </small>
      </label>
      <div className="row">
        <label className="field">
          <span>동시에 도는 요청</span>
          <input
            className="input"
            type="number"
            required
            min={1}
            max={CONCURRENCY_MAX}
            value={concurrency}
            onChange={(e) => setConcurrency(e.target.value)}
          />
        </label>
        <label className="field">
          <span>기다릴 수 있는 요청</span>
          <input
            className="input"
            type="number"
            required
            min={1}
            max={QUEUE_MAX}
            value={queueMax}
            onChange={(e) => setQueueMax(e.target.value)}
          />
        </label>
      </div>
      {problem && <p className="error">{problem}</p>}
      <div className="row">
        <button type="submit" className="cta small" disabled={busy || !label.trim()}>
          {busy ? '저장하는 중' : current ? '저장' : '키 만들기'}
        </button>
        <button type="button" className="ghost" disabled={busy} onClick={onCancel}>
          닫기
        </button>
      </div>
    </form>
  );
}
