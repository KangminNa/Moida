'use client';

import { useHubCommandQueue } from '../../../_hub/live';
import type { HubCommandQueue } from '../../../_hub/types';
import { ago } from '../../../_lib/time-ago';

type QueueItem = HubCommandQueue['items'][number];

const KIND_LABEL: Record<QueueItem['kind'], string> = {
  used: '명령으로 해냄',
  failed: '명령 실패',
  recovered: '실패 뒤 해냄',
  new_success: '명령 없이 해냄',
};
const STATE_LABEL: Record<QueueItem['state'], string> = {
  queued: '기다림',
  working: '정리 중',
  done: '반영함',
  skipped: '넘김',
};

/** 정리 큐의 최근 50개: 서버 러너가 하나씩 꺼내 새 명령 · 새 버전으로 남기거나 까닭을 적고 넘긴다 */
export function CommandQueue() {
  const queue = useHubCommandQueue();
  if (queue.error) return <p className="error">{queue.error}</p>;
  if (queue.data === null) return <p className="label-mono loading">불러오는 중…</p>;
  if (queue.data.items.length === 0) return <p className="note rows-empty">쌓인 것 없음</p>;
  return (
    <ul className="list book-list" aria-label="정리 큐">
      {queue.data.items.map((i) => (
        <li key={i.id}>
          <div className="row">
            <b>{i.command ?? '새 명령 후보'}</b>
            <span className="note">{KIND_LABEL[i.kind]}</span>
            <span className={i.state === 'skipped' ? 'pill strong' : 'pill'}>
              {STATE_LABEL[i.state]}
              {i.state === 'done' && i.revision ? ` v${i.revision}` : ''}
            </span>
            <span className="note">{ago(i.createdAt)}</span>
          </div>
          {i.note && <p className="note">{i.note}</p>}
        </li>
      ))}
    </ul>
  );
}
