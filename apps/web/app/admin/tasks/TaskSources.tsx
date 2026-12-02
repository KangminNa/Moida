import { when } from '../../_task/labels';
import type { TaskDetail } from '../../_task/types';

/** 출처 등급의 이름 (서버 SourceTier) */
const TIERS: Record<string, string> = {
  official: '공식',
  primary: '원문',
  press: '언론',
  community: '커뮤니티',
  unknown: '모름',
};

/**
 * 찾은 것 (Moda 2 찾기): 이 일이 쓴 검색어와 읽은 페이지, 페이지마다 출처 등급. 답의 출처 검사가 이 목록으로
 * "읽은 주소인가"를 본다. 관리자에게는 오지 않고 여기서만 본다
 */
export function TaskSources({ sources }: { sources: TaskDetail['sources'] }) {
  if (sources.length === 0) return null;
  return (
    <section className="panel" aria-labelledby="task-sources">
      <h2 id="task-sources">찾은 것</h2>
      <ol className="list" aria-label="검색어와 읽은 페이지">
        {sources.map((s) => (
          <li key={s.id} className="list-cell">
            {s.kind === 'query' ? (
              <span>검색 · {s.query}</span>
            ) : (
              <span>
                읽음 · {TIERS[s.tier ?? 'unknown'] ?? s.tier} ·{' '}
                <a href={s.url ?? '#'} target="_blank" rel="noreferrer noopener">
                  {s.title || s.url}
                </a>
              </span>
            )}{' '}
            <span className="label-mono">{when(s.createdAt)}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
