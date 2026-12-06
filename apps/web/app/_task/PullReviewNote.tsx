'use client';

import type { CodePull } from './types';

type Review = NonNullable<CodePull['review']>;

const VERDICTS: Record<string, string> = { pass: '통과', fix: '고칠 것 있음' };
const POSTS: Record<string, string> = {
  due: 'GitHub에 남기는 중',
  posted: 'GitHub에 남김',
  failed: 'GitHub에 남기지 못함',
};

/**
 * 승인 카드의 AI PR 검토 (K3b-2, docs/코드작업.md 9장): 코드 검토 에이전트의 마지막 판정 · 요약 · 남은 지적.
 * 판정이 고칠 것이고 다시 맡겼으면(redo) 에이전트가 고치는 중이라 이 승인은 곧 닫힌다
 */
export function PullReviewNote({ review }: { review: Review }) {
  if (review.state === 'open')
    return <p className="label-mono">코드 검토 에이전트가 {review.round}회차 검토 중</p>;
  if (review.state === 'stale') return null;
  const open = review.findings.filter((f) => f.severity !== 'nit');
  return (
    <section aria-label="PR 검토">
      <p>
        <b>
          AI 검토 {review.round}회차 · {VERDICTS[review.verdict ?? ''] ?? review.verdict}
        </b>
        {review.next === 'redo' && ' · 에이전트가 고쳐 다시 올려요'}
        {review.postState && ` · ${POSTS[review.postState] ?? review.postState}`}
      </p>
      {review.summary && <p>{review.summary}</p>}
      {open.length > 0 && (
        <ul>
          {open.map((f) => (
            <li key={`${f.path}:${f.line}:${f.body}`}>
              [{f.severity}] {f.path}
              {f.line ? `:${f.line}` : ''} {f.body}
            </li>
          ))}
        </ul>
      )}
      {review.postError && <p className="warn">GitHub에 남기지 못함: {review.postError}</p>}
    </section>
  );
}
