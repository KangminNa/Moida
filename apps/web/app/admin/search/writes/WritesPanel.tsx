'use client';

import { useEvery } from '../../../_lib/use-every';
import { useWrites } from '../../../_search/live';
import type { Write } from '../../../_search/types';
import { when } from '../../../_task/labels';

const STATUS: Record<Write['status'], string> = {
  writing: '쓰는 중',
  done: '끝남',
  failed: '실패',
};
const MODE: Record<Write['mode'], string> = { new: '새 글', diff: '바뀐 자료로 고침' };

/** 쓰는 중인 일이 있을 때 다시 읽는 간격 (검색 모듈은 아직 변경 신호를 내지 않는다) */
const REREAD_MS = 5000;

// 글 일 목록: 같은 질문 · 같은 모집단이면 앞 글을 그대로 쓰고(일 없음), 모집단이 바뀌면 고치기, 처음이면 새 글.
// 끝난 일은 글을 새 탭으로 연다
export function WritesPanel() {
  const writes = useWrites();
  const items = writes.data?.items;
  useEvery(REREAD_MS, writes.reload, items?.some((w) => w.status === 'writing') ?? false);
  return (
    <section className="panel" aria-labelledby="writes-list">
      <div className="sec-title flat">
        <h2 id="writes-list">최근 글 일</h2>
      </div>
      <p className="note">
        에이전트는 서버가 고른 자료만 받아 글을 써요. 저장할 때 서버가 자료 밖의 카드 · 빠진 칸을
        막고, 막히면 다시 써요.
      </p>
      {writes.error && <p className="error">{writes.error}</p>}
      {items === undefined ? (
        !writes.error && <p className="label-mono loading">불러오는 중…</p>
      ) : items.length === 0 ? (
        <p className="rows-empty">아직 글 일 없음</p>
      ) : (
        <ul className="list" aria-label="글 일 목록">
          {items.map((w) => (
            <li key={w.id} className="item">
              <div className="item-main">
                <b>{w.key}</b>
                <small>
                  {STATUS[w.status]} · {MODE[w.mode]} · 시도 {w.tries}번 · {when(w.createdAt)}
                  {w.error && ` · ${w.error}`}
                </small>
              </div>
              {w.articleId && (
                <a
                  className="ghost"
                  href={`/search/a/${w.articleId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  글 보기
                </a>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
