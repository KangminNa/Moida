'use client';

import { useState } from 'react';
import { when } from '../../_task/labels';

/** 이보다 길면 접는다 */
const LINES = 12;
const LENGTH = 900;

// 사람의 말풍선. 긴 글(붙여 넣은 문서)은 앞부분만 보이고 누르면 펼친다 (2026-12-28에 ChatTurns에서 나눴다)
export function MineBubble({ who, at, text }: { who: string; at?: string; text: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > LENGTH || text.split('\n').length > LINES;
  return (
    <div className="bubble mine">
      <span className="bubble-meta">
        {who}
        {at ? ` · ${when(at)}` : ''}
      </span>
      <p className={long && !open ? 'text folded' : 'text'}>{text}</p>
      {long && (
        <button
          type="button"
          className="text-button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {open ? '접기' : `전체 보기 · ${text.length.toLocaleString('ko-KR')}자`}
        </button>
      )}
    </div>
  );
}
