'use client';

import { api } from '../../../_lib/client-api';
import { useAction } from '../../../_lib/use-action';
import { useTopics } from '../../../_search/live';
import type { Topic } from '../../../_search/types';
import { TopicForm } from './TopicForm';

const STATUS: Record<Topic['status'], string> = {
  candidate: '후보',
  active: '매일 모음',
  retired: '그만 모음',
};
const CONFLICT = '이미 바뀐 칸이에요. 최신 내용을 다시 읽었어요';

/** 칸 한 줄의 이름 (지역 ''은 전국) */
function cellName(t: Topic): string {
  return `${t.category} · ${t.region === '' ? '전국' : t.region}`;
}

// 주제 칸: 카테고리 · 지역. AI가 새 칸을 만나면 후보로 올리고, 켠 칸만 매일 새벽 모은다
// (구독 · 최근 7일 검색 · 요청이 많은 칸부터)
export function TopicsPanel() {
  const topics = useTopics();
  const action = useAction();
  const items = topics.data?.items;

  function set(t: Topic, status: Topic['status']) {
    void action.run(
      t.id,
      () => api('PATCH', `/api/search/topics/${t.id}`, { status, version: t.version }),
      { done: `${cellName(t)} ${STATUS[status]}`, reload: topics.reload, conflict: CONFLICT },
    );
  }

  function add(draft: { category: string; region: string }) {
    void action.run('add', () => api('POST', '/api/search/topics', draft), {
      done: `${draft.category} 칸 더함`,
      reload: topics.reload,
    });
  }

  return (
    <section className="panel" aria-labelledby="topics-list">
      <div className="sec-title flat">
        <h2 id="topics-list">주제 칸</h2>
      </div>
      <TopicForm busy={action.busy === 'add'} onSubmit={add} />
      {(topics.error ?? action.problem) && (
        <p className="error">{topics.error ?? action.problem}</p>
      )}
      {items === undefined ? (
        !topics.error && <p className="label-mono loading">불러오는 중…</p>
      ) : items.length === 0 ? (
        <p className="rows-empty">아직 칸 없음. 요청 글을 모으면 AI가 후보로 올려요</p>
      ) : (
        <ul className="list" aria-label="주제 칸 목록">
          {items.map((t) => (
            <li key={t.id} className="item">
              <div className="item-main">
                <b>{cellName(t)}</b>
                <small>
                  {STATUS[t.status]} · {t.createdBy === 'ai' ? 'AI가 올림' : '관리자'} · 요청{' '}
                  {t.requests}번{t.subscribers !== null && ` · 구독 ${t.subscribers}개`}
                </small>
              </div>
              {t.status === 'active' ? (
                <button
                  className="ghost"
                  type="button"
                  disabled={action.busy !== null}
                  onClick={() => set(t, 'retired')}
                >
                  그만 모으기
                </button>
              ) : (
                <button
                  className="cta"
                  type="button"
                  disabled={action.busy !== null}
                  onClick={() => set(t, 'active')}
                >
                  매일 모으기
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
