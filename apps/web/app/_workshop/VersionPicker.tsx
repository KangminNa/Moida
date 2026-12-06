'use client';

import { when } from '../_task/labels';
import { BY_LABELS, reviewLabel } from './labels';
import type { Item } from './types';

// 결과물의 버전 고르기와 비교할 옛 버전 (W2b): 칩 하나가 버전 하나, 비교는 고른 버전 말고 하나
export function VersionPicker({
  versions,
  shownId,
  baseId,
  onPick,
  onAgainst,
}: {
  versions: Item['versions'];
  shownId: string | null;
  baseId: string | null;
  onPick: (id: string) => void;
  onAgainst: (id: string | null) => void;
}) {
  return (
    <div className="row">
      {versions.map((v) => (
        <button
          key={v.id}
          type="button"
          className="chip"
          aria-pressed={v.id === shownId}
          title={[BY_LABELS[v.byKind], v.note, reviewLabel(v.review), when(v.createdAt)]
            .filter(Boolean)
            .join(' · ')}
          onClick={() => onPick(v.id)}
        >
          v{v.n}
        </button>
      ))}
      {versions.length > 1 && (
        <select
          className="input small"
          aria-label="비교할 버전"
          value={baseId ?? ''}
          onChange={(e) => onAgainst(e.target.value || null)}
        >
          <option value="">비교 안 함</option>
          {versions
            .filter((v) => v.id !== shownId)
            .map((v) => (
              <option key={v.id} value={v.id}>
                v{v.n}과 비교
              </option>
            ))}
        </select>
      )}
    </div>
  );
}
