'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ApprovalBriefSmall } from './ApprovalBrief';
import { ChangeLines } from './ChangeLines';
import { ChatCardGate } from './ChatCardGate';
import { ChatCardReview, checksLine } from './ChatCardReview';
import { actionLabel, DELIVER_LABELS } from './labels';
import { OutputOpen } from './parts';
import type { ChatCard } from './types';

// 결과 카드 (2차 2단계): 대화 화면과 승인 화면(칸반에서 연 승인, 2026-11-25)이 함께 쓴다. 항목(결과물 · 동작)마다 고르고, 승인(고른 개수) · 수정 요청 · 반려.
// 승인하면 고른 동작은 실행되고 고르지 않은 동작은 반려, 고르지 않은 결과물은 휴지통(30일). 수정 요청은 메모가 다음 회차로.
// 고른 것 · 메모는 이 폼의 상태다. 결정은 패널이 보낸다 (카드가 바뀌면 key로 새로 그린다).
// 검증 고리 V: 검토자가 고르지 말라고 한 항목은 처음부터 풀어 두고, 고칠 것이 남았으면 메모에 미리 채운다
export function ChatCardForm({
  card,
  busy,
  problem,
  onDecide,
}: {
  card: ChatCard;
  busy: boolean;
  problem: string | null;
  onDecide: (body: { decision: string; note?: string; picked?: string[] }) => void;
}) {
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => {
    const skip = card.review?.skip ?? [];
    return new Set(card.items.filter((i) => !skip.includes(i.label)).map((i) => i.id));
  });
  const [note, setNote] = useState(() =>
    card.review?.verdict === 'fix' ? card.review.fixes.map((fix) => `- ${fix}`).join('\n') : '',
  );

  /** 하나도 고르지 않은 승인은 모두 버리기가 된다: 막고 반려로 (서버도 막는다, 2026-12-11) */
  const nothing = picked.size === 0 && card.items.length > 0;

  function toggle(id: string) {
    const next = new Set(picked);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPicked(next);
  }

  return (
    <section className="panel result-card" aria-labelledby="result-card">
      <div className="sec-title flat">
        <h2 id="result-card">결과 카드</h2>
        <small className="label-mono">회차 {card.turn}</small>
      </div>
      {card.deliver && (
        <p className={card.passed || card.continues ? 'note' : 'warn'}>
          받을 것 · {DELIVER_LABELS[card.deliver] ?? card.deliver}{' '}
          {card.passed
            ? '· 검사 통과'
            : card.continues
              ? '· 승인하면 이어서 만듦'
              : '· 검사에 떨어짐 (결과에 없음)'}
        </p>
      )}
      {/* 전달 전 검토 (2026-11-29): 세 단계를 지났는지와 회차마다 한 줄. 통과하지 못했으면 남은 문제 */}
      <ChatCardGate card={card} />
      {/* 넓으면 두 칸: 왼쪽 검토 판정, 오른쪽 항목 · 메모 · 단추 (검토가 없으면 한 칸) */}
      <div className="result-body">
        <ChatCardReview card={card} />
        <div className="result-side">
          <ul className="list" aria-label="결과 항목">
            {card.items.map((item) => (
              <li key={item.id} className="list-cell result-item">
                <label className="result-pick">
                  <input
                    type="checkbox"
                    checked={picked.has(item.id)}
                    onChange={() => toggle(item.id)}
                  />
                  <span>
                    <b>{item.kind === 'action' ? actionLabel(item.label) : item.label}</b>
                    {item.kind === 'action' ? (
                      // 승인 카드의 줄 (2026-12-14): 무엇을 · 승인하면 · 반려하면 · 왜
                      <ApprovalBriefSmall brief={item.brief} />
                    ) : (
                      <small>결과물 · 고르지 않으면 휴지통</small>
                    )}
                    {checksLine(item.checks) && <small>{checksLine(item.checks)}</small>}
                    {item.changes && <ChangeLines lines={item.changes} setting={item.setting} />}
                  </span>
                </label>
                {item.kind === 'output' ? (
                  <OutputOpen id={item.id} name={item.label} />
                ) : (
                  // 대상의 실제 내용(글 · 클릭의 페이지 · 버튼 · 화면 · PR)은 승인 화면이 대상 모듈에서 읽어 보인다
                  <Link className="ghost" href={`/admin/approvals/${item.id}`}>
                    자세히
                  </Link>
                )}
              </li>
            ))}
          </ul>
          <label className="field">
            <span>메모 (수정 요청이면 꼭)</span>
            <textarea
              className="input"
              rows={2}
              maxLength={4000}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          {problem && (
            <p className="error" role="alert">
              {problem}
            </p>
          )}
          <div className="row result-actions">
            <button
              type="button"
              className="cta small"
              disabled={busy || nothing}
              onClick={() =>
                onDecide({
                  decision: 'approve',
                  picked: [...picked],
                  ...(note.trim() ? { note } : {}),
                })
              }
            >
              승인 ({picked.size}/{card.items.length})
            </button>
            {nothing && <small className="note">하나 이상 골라요</small>}
            <button
              type="button"
              className="ghost"
              disabled={busy || !note.trim()}
              onClick={() => onDecide({ decision: 'revise', note })}
            >
              수정 요청
            </button>
            <button
              type="button"
              className="ghost"
              disabled={busy}
              onClick={() => {
                if (!window.confirm('모두 반려할까요? 동작은 취소되고 결과물은 휴지통으로 가요'))
                  return;
                onDecide({ decision: 'reject', ...(note.trim() ? { note } : {}) });
              }}
            >
              반려
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
