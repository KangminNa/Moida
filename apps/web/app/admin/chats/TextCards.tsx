import type { TextCard } from './chat-paste';

/** 카드 하나. at은 참조 목록 안의 자리(빼기), 없으면 올리는 중 */
export type TextItem = TextCard & { key: string; at: number | null };

// 붙인 글의 카드 (2026-12-28): 첫 줄과 "붙여 넣음 · 173줄". 입력 칸에서는 누르면 글로 풀어 넣고, ×로 뺀다.
// 보낸 메시지 아래에서는 보기만 한다
export function TextCards({
  items,
  onRemove,
  onUnfold,
}: {
  items: readonly TextItem[];
  onRemove?: (at: number) => void;
  onUnfold?: (at: number) => void;
}) {
  if (items.length === 0) return null;
  return (
    <ul className="text-cards" aria-label="붙인 글">
      {items.map((c) => {
        const { at } = c;
        const note = [c.pasted ? '붙여 넣음' : '글 파일', c.lines && `${c.lines}줄`]
          .filter(Boolean)
          .join(' · ');
        const face = (
          <>
            <b>{c.title}</b>
            <small role={at === null ? 'status' : undefined}>
              {at === null ? '올리는 중' : note}
            </small>
          </>
        );
        return (
          <li key={c.key}>
            {onUnfold && at !== null && c.text ? (
              <button
                type="button"
                className="text-card"
                title="입력 칸에 글로 풀기"
                onClick={() => onUnfold(at)}
              >
                {face}
              </button>
            ) : (
              <span className="text-card">{face}</span>
            )}
            {onRemove && at !== null && (
              <button
                type="button"
                className="photo-remove"
                aria-label={`${c.title} 빼기`}
                onClick={() => onRemove(at)}
              >
                ×
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
