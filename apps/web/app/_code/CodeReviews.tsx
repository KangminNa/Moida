'use client';

import { useState } from 'react';
import { api } from '../_lib/client-api';
import { ago } from '../_lib/time-ago';
import { useAction } from '../_lib/use-action';
import type { CodeReviewItem, CodeReviewList } from '../_task/types';
import { Icon } from '../_ui/Icon';
import { type BranchPull, PULLS } from './use-pull';

/** 주소의 file 칸에 넣는 이름. 파일 경로는 :로 시작하지 않는다 */
export const REVIEWS = ':reviews';

const RESULT: Readonly<Record<string, string>> = {
  fixed: '고침',
  declined: '고치지 않음',
  question: '되물음',
};

/** Moda가 처리했고 아직 답글을 남기지 않은 의견 */
export const needsReply = (i: CodeReviewItem): boolean =>
  i.status === 'answered' && i.replyStatus !== 'sent' && i.replyStatus !== 'asked';

// PR에 달린 리뷰 의견 (O6b 2026-12-24, docs/허브.md 5x): 답글은 사람이 읽고 고친 뒤 눌러야 GitHub에 올라간다.
// 봇 · 바깥 사람 · 일반 대화는 저절로 맡기지 않고 여기서 골라 맡긴다
export function CodeReviews({
  found,
  onFile,
}: {
  found: BranchPull;
  onFile: (path: string | null) => void;
}) {
  const { pull, reviews, reload } = found;
  const act = useAction();
  // 고친 초안. 비우면 그 의견에는 답글을 남기지 않는다
  const [drafts, setDrafts] = useState<Readonly<Record<string, string>>>({});
  const items = reviews.data?.items ?? [];
  const bodyOf = (i: CodeReviewItem) => (drafts[i.id] ?? i.reply).trim();
  const replying = items.filter(needsReply);
  const ready = replying.filter((i) => bodyOf(i) !== '');
  const doing = items.filter(
    (i) => i.status === 'asked' || i.status === 'waiting' || i.replyStatus === 'asked',
  );
  const listed = items.filter((i) => i.status === 'listed');
  const done = items.filter((i) => i.status === 'resolved' || i.replyStatus === 'sent');

  function reply() {
    const sending = ready.map((i) => ({ id: i.id, body: bodyOf(i) }));
    void act.run(
      'reply',
      () =>
        api<CodeReviewList>('POST', `${PULLS}/${pull?.id}/review-items/reply`, { items: sending }),
      { reload, conflict: '그사이 바뀐 의견이 있어요. 다시 확인해 주세요' },
    );
  }
  const take = (ids: readonly string[]) =>
    void act.run(
      'take',
      () => api<CodeReviewList>('POST', `${PULLS}/${pull?.id}/review-items/take`, { ids }),
      { reload },
    );

  return (
    <section className="code-main" aria-label="리뷰 의견">
      <header className="code-head">
        <button
          type="button"
          className="icon-button code-back"
          aria-label="목록으로"
          onClick={() => onFile(null)}
        >
          <Icon name="back" />
        </button>
        <strong className="code-reviews-title">리뷰 의견</strong>
        {ready.length > 0 && (
          <button
            type="button"
            className="cta small fit"
            disabled={act.busy !== null}
            onClick={reply}
          >
            {act.busy === 'reply' ? '남기는 중' : `GitHub에 답글 ${ready.length}개 남기기`}
          </button>
        )}
      </header>
      {act.problem && <p className="error">{act.problem}</p>}
      {reviews.error && <p className="error">{reviews.error}</p>}
      {!reviews.data && !reviews.error && <p className="label-mono loading">불러오는 중…</p>}
      <div className="code-reviews">
        {reviews.data && items.length === 0 && (
          <p className="rows-empty">아직 달린 의견이 없어요</p>
        )}
        <Group title="답글 확인" items={replying} onFile={onFile}>
          {(i) => (
            <>
              <textarea
                aria-label="답글"
                rows={3}
                maxLength={10_000}
                placeholder="비워 두면 답글을 남기지 않아요"
                value={drafts[i.id] ?? i.reply}
                onChange={(e) => setDrafts((d) => ({ ...d, [i.id]: e.target.value }))}
              />
              {i.replyStatus === 'failed' && (
                <p className="error">답글을 남기지 못했어요. {i.replyError}</p>
              )}
            </>
          )}
        </Group>
        <Group title="처리하는 중" items={doing} onFile={onFile} />
        <Group title="맡기지 않은 의견" items={listed} onFile={onFile}>
          {(i) => (
            <button
              type="button"
              className="ghost small"
              disabled={act.busy !== null || !pull?.review.on}
              title={pull?.review.on ? undefined : '리뷰 이어 고치기를 켜면 맡길 수 있어요'}
              onClick={() => take([i.id])}
            >
              Moda에게 맡기기
            </button>
          )}
        </Group>
        <Group title="끝난 의견" items={done} onFile={onFile}>
          {(i) => i.replyStatus === 'sent' && <p className="code-review-said">{i.reply}</p>}
        </Group>
      </div>
    </section>
  );
}

function Group({
  title,
  items,
  onFile,
  children,
}: {
  title: string;
  items: readonly CodeReviewItem[];
  onFile: (path: string) => void;
  children?: (item: CodeReviewItem) => React.ReactNode;
}) {
  if (items.length === 0) return null;
  return (
    <section aria-label={title}>
      <h3>
        {title} <span>{items.length}</span>
      </h3>
      <ul>
        {items.map((i) => (
          <li key={i.id}>
            <Opinion item={i} onFile={onFile} />
            {children?.(i)}
          </li>
        ))}
      </ul>
    </section>
  );
}

function stateOf(i: CodeReviewItem): string | null {
  if (i.replyStatus === 'asked') return '답글 남기는 중';
  if (i.replyStatus === 'sent') return '답글 남김';
  if (i.status === 'resolved') return '해결됨';
  if (i.status === 'waiting') return '곧 맡겨요';
  if (i.status === 'asked') return '고치는 중';
  if (i.status === 'answered') return RESULT[i.result ?? ''] ?? '답 없음';
  return null;
}

function Opinion({ item, onFile }: { item: CodeReviewItem; onFile: (path: string) => void }) {
  const state = stateOf(item);
  return (
    <>
      <div className="code-review-head">
        {item.path ? (
          <button type="button" title={item.path} onClick={() => onFile(item.path)}>
            {item.path.split('/').at(-1)}
            {item.line && `:${item.line}`}
          </button>
        ) : (
          <span>{item.kind === 'review' ? '리뷰' : 'PR 대화'}</span>
        )}
        {state && (
          <span
            className="code-review-state"
            data-state={item.replyStatus === 'asked' ? 'asked' : item.status}
          >
            {state}
          </span>
        )}
        {item.url && (
          <a href={item.url} target="_blank" rel="noopener noreferrer">
            GitHub
          </a>
        )}
      </div>
      {item.words.map((w) => (
        <div key={w.id} className="code-review-word">
          <b>{w.author}</b>
          <p>{w.body}</p>
        </div>
      ))}
      <small className="code-review-at">{ago(item.saidAt)}</small>
    </>
  );
}
