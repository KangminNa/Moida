import { useRef } from 'react';
import type { Tab } from './screen-feed';

/** 에이전트가 쓰는 탭의 표시 (콘솔 U4b): 누구인지와 도움이 필요한지 */
export type TabMark = { label: string; help: boolean };

// 서버 브라우저의 탭 줄 (2026-12-05, 브라우저가 중심 B1). 누르면 그 탭을 보고 Chrome에서도 앞으로 올린다.
// 에이전트가 쓰는 탭은 앞에 O.D 표시와 이름(마우스를 올리면), 도움이 필요하면 빨간 점 (콘솔 U4b 2026-12-07).
// 서버의 목록은 마지막으로 앞에 온 차례라 누를 때마다 순서가 바뀐다: 줄은 처음 본 차례로 둔다 (브라우저의 탭 줄처럼)
export function TabStrip({
  tabs,
  current,
  pick,
  marks,
}: {
  tabs: readonly Tab[];
  current: string | null;
  pick: (id: string) => void;
  /** 탭 id → 에이전트 표시 */
  marks?: ReadonlyMap<string, TabMark>;
}) {
  const seen = useRef(new Map<string, number>());
  for (const t of tabs) if (!seen.current.has(t.id)) seen.current.set(t.id, seen.current.size);
  const ordered = [...tabs].sort(
    (a, b) => (seen.current.get(a.id) ?? 0) - (seen.current.get(b.id) ?? 0),
  );
  return (
    <div className="chips" role="tablist" aria-label={`탭 ${tabs.length}개`}>
      {ordered.map((t) => {
        const mark = marks?.get(t.id);
        return (
          <button
            key={t.id}
            type="button"
            role="tab"
            className="chip"
            aria-selected={t.id === current}
            title={mark ? `${mark.label} · ${t.url}` : t.url}
            onClick={() => t.id !== current && pick(t.id)}
          >
            {mark && (
              <span className="tab-mark">
                <span aria-hidden="true">O.D</span>
                <span className="sr">{mark.label}</span>
                {mark.help && <span className="dot" title="도움 필요" />}
              </span>
            )}
            {short(t.title || t.url || '빈 탭')}
          </button>
        );
      })}
    </div>
  );
}

/** 탭 이름은 24자까지 */
function short(text: string): string {
  return text.length > 24 ? `${text.slice(0, 23)}…` : text;
}
