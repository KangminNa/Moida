import { useMemo } from 'react';
import { diffCount, lineDiff } from './line-diff';
import type { ItemVersion } from './types';
import { VersionView } from './VersionView';

/** 줄 앞 표시 */
const MARKS = { same: ' ', add: '+', del: '−' } as const;

// 버전 둘 비교 (docs/작업장.md 13.5, W2b): 글은 옛 버전 → 새 버전의 줄 단위 차이, 그림 · 시안 · 파일은 나란히
// (좁은 화면은 위아래). 비교는 화면에서만 한다 (서버는 바뀌지 않는다)
export function VersionCompare({
  older,
  newer,
  title,
}: {
  older: ItemVersion;
  newer: ItemVersion;
  title: string;
}) {
  const lines = useMemo(
    () => (older.body !== null && newer.body !== null ? lineDiff(older.body, newer.body) : null),
    [older.body, newer.body],
  );
  if (!lines)
    return (
      <div className="compare-pair">
        {[older, newer].map((v) => (
          <figure key={v.id} className="stack">
            <figcaption className="note">v{v.n}</figcaption>
            <VersionView version={v} title={`${title} v${v.n}`} />
          </figure>
        ))}
      </div>
    );
  const count = diffCount(lines);
  return (
    <section className="stack" aria-label={`v${older.n}과 v${newer.n} 비교`}>
      <small className="note">
        v{older.n} → v{newer.n} · 더한 줄 {count.add} · 뺀 줄 {count.del}
      </small>
      {count.add + count.del === 0 ? (
        <p className="rows-empty">바뀐 줄 없음</p>
      ) : (
        <ol className="diff-lines">
          {lines.map((line, n) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: 비교 결과는 바뀌지 않는 목록이고 같은 줄이 여러 번 나온다
            <li key={n} className={`diff-${line.kind}`}>
              <span className="diff-mark">{MARKS[line.kind]}</span>
              {line.text || ' '}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
