'use client';

import { type FormEvent, useState } from 'react';
import { Icon } from '../../_ui/Icon';

/** 조건 수 · 글자 한도 (서버 CreateWebFindInput과 같다) */
const MAX = 8;
const TEXT_MAX = 40;

// 이 조건으로 걸렀다는 칩 줄 (2026-12-12): 빼거나(×) 더하면(+ 조건) 같은 말로 새로 찾는다.
// 관리자가 고른 조건이 있으면 그것, 없으면 에이전트가 물음에서 나눈 조건이다 (짐작한 것은 옅게)
export function FindChips({
  chips,
  busy,
  onChange,
}: {
  chips: readonly { text: string; assumed: boolean }[];
  busy: boolean;
  onChange: (conditions: string[]) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState('');
  const texts = chips.map((c) => c.text);

  function add(e: FormEvent) {
    e.preventDefault();
    const next = text.trim();
    if (!next) return;
    onChange([...texts.filter((t) => t !== next), next]);
  }

  return (
    <div className="find-chips">
      {chips.length > 0 && <small>이 조건으로 걸렀어요</small>}
      {chips.map((chip) => (
        <span key={chip.text} className={chip.assumed ? 'find-chip assumed' : 'find-chip'}>
          {chip.text}
          {chip.assumed && <em>짐작</em>}
          <button
            type="button"
            className="find-chip-x"
            aria-label={`${chip.text} 빼고 다시 찾기`}
            disabled={busy}
            onClick={() => onChange(texts.filter((t) => t !== chip.text))}
          >
            <Icon name="x" />
          </button>
        </span>
      ))}
      {adding ? (
        <form className="find-chip-add" onSubmit={add}>
          <input
            aria-label="더할 조건"
            value={text}
            maxLength={TEXT_MAX}
            placeholder="예: 주차 가능"
            onChange={(e) => setText(e.target.value)}
            disabled={busy}
          />
          <button type="submit" className="ghost" disabled={busy || !text.trim()}>
            다시 찾기
          </button>
        </form>
      ) : (
        chips.length < MAX && (
          <button type="button" className="find-chip add" onClick={() => setAdding(true)}>
            + 조건
          </button>
        )
      )}
    </div>
  );
}
