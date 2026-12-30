import { useState } from 'react';
import { ago } from '../../_lib/time-ago';
import { findRepos, type RepoRow } from './work-add';

// 저장소 고르기 (프로젝트 추가 창): 찾기 칸과 줄들. 컴퓨터로 받을 때와 컴퓨터 없이 만들 때가 함께 쓴다
export function WorkAddRepos({
  rows,
  loading,
  problem,
  more,
  computer,
  picked,
  onPick,
  onOpen,
}: {
  rows: readonly RepoRow[];
  loading: boolean;
  problem: string | null;
  /** 보이는 것 말고 더 있다 */
  more: boolean;
  /** 이미 받아 둔 것에 적을 컴퓨터 이름 */
  computer: string | null;
  picked: string | null;
  onPick: (name: string) => void;
  /** 이미 있는 폴더 열기 */
  onOpen?: (folder: string) => void;
}) {
  const [text, setText] = useState('');
  const found = findRepos(rows, text);
  return (
    <>
      <input
        type="search"
        className="work-add-find"
        placeholder="저장소 찾기"
        aria-label="저장소 찾기"
        spellCheck={false}
        value={text}
        onChange={(e) => setText(e.target.value)}
      />
      <div className="work-add-list">
        {problem && <p className="error">{problem}</p>}
        {found.map((r) => (
          <div key={r.name} className="work-add-row" data-on={picked === r.name || undefined}>
            <button type="button" aria-pressed={picked === r.name} onClick={() => onPick(r.name)}>
              <span>
                <b>{r.name}</b>
                <i>{r.closed ? '비공개' : '공개'}</i>
              </span>
              <small>{r.here ? `${computer}에 있어요 · ${r.here}` : r.about || '설명 없음'}</small>
            </button>
            {r.here && onOpen ? (
              <button
                type="button"
                className="work-add-open"
                aria-label={`${r.name} 열기`}
                onClick={() => r.here && onOpen(r.here)}
              >
                열기
              </button>
            ) : (
              r.at && <time dateTime={r.at}>{ago(r.at)}</time>
            )}
          </div>
        ))}
        {found.length === 0 &&
          !problem &&
          (loading ? (
            <p className="label-mono loading">불러오는 중…</p>
          ) : (
            <p className="rows-empty">
              {rows.length === 0 ? '볼 수 있는 저장소가 없어요' : '찾는 저장소가 없어요'}
            </p>
          ))}
        {found.length > 0 && more && (
          <p className="rows-empty">최근 300개까지 보여요. 없으면 주소로 가져와 주세요</p>
        )}
      </div>
    </>
  );
}
