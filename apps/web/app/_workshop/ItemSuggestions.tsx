'use client';

import { when } from '../_task/labels';
import type { Suggestion } from './types';

// 결과물 화면의 열린 AI 제안 줄 (W3e-1 · K2b): 원래 글이 그대로(출발한 버전이 마지막)면 모두 받기, 아니면 편집기에서 문단마다
export function ItemSuggestions({
  suggestions,
  latestN,
  writable,
  busy,
  onAccept,
}: {
  suggestions: readonly Suggestion[];
  latestN: number | null;
  writable: boolean;
  busy: boolean;
  onAccept: (suggestion: Suggestion) => void;
}) {
  if (suggestions.length === 0) return null;
  return (
    <div className="stack">
      <p className="note">
        AI 제안 {suggestions.length}개: 같이 쓰기에서 문단마다 받거나 버려요. 원래 글이 그대로면
        모두 받기로 새 버전이 돼요
      </p>
      {writable &&
        suggestions.map((s) => (
          <div key={s.id} className="row">
            <small>
              {[`v${s.baseN}에서`, s.note, when(s.createdAt)].filter(Boolean).join(' · ')}
            </small>
            <button
              type="button"
              className="small"
              disabled={busy || s.baseN !== latestN}
              title={s.baseN !== latestN ? '새 버전이 생겨 편집기에서 골라 받아요' : undefined}
              onClick={() => onAccept(s)}
            >
              모두 받기
            </button>
          </div>
        ))}
    </div>
  );
}
