'use client';

import Link from 'next/link';
import { api } from '../../_lib/client-api';
import { ago } from '../../_lib/time-ago';
import { useLiveValue } from '../../_lib/use-live';
import type { WebFindList, WebFindResult } from '../../_task/types';
import { Icon } from '../../_ui/Icon';
import { findHref } from './find-start';
import { STATE_LABELS } from './find-states';

// 결과 화면 옆 칸 (2026-12-12): 읽은 곳(막혀 건너뛴 곳은 흐리게, 로그인이 필요한 곳은 자물쇠) · 최근 찾기(흐름마다 마지막 것)
export function FindSide({
  sources,
  current,
}: {
  sources: WebFindResult['sources'];
  current: string | null;
}) {
  const recent = useLiveValue<WebFindList>(
    'web-finds',
    () => api<WebFindList>('GET', '/api/web-finds'),
    ['task.web_find.changed', 'task.task.changed'],
  );
  return (
    <aside className="find-side">
      {sources.length > 0 && (
        <section className="find-box">
          <h2>읽은 곳</h2>
          <ul className="find-read">
            {sources.map((s) => (
              <li key={s.name} className={s.blocked || s.loginUrl ? 'no' : undefined}>
                <Icon name={s.loginUrl ? 'lock' : s.blocked ? 'x' : 'check'} />
                {s.name}
                <small>
                  {s.loginUrl ? '로그인 필요' : s.blocked ? '막혀서 건너뜀' : `${s.read}곳 읽음`}
                </small>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="find-box">
        <h2>최근 찾기</h2>
        {recent.error && <p className="error">{recent.error}</p>}
        {!recent.data && !recent.error && <p className="label-mono loading">불러오는 중…</p>}
        {recent.data?.items.length === 0 && <p className="rows-empty">아직 없음</p>}
        <ul className="find-recent">
          {recent.data?.items.map((f) => (
            <li key={f.id}>
              <Link href={findHref(f.id)} aria-current={f.id === current ? 'page' : undefined}>
                <b className="clamp-1">{f.q}</b>
                <small>
                  {f.state === 'done' ? `${f.cards}곳` : STATE_LABELS[f.state]} · {ago(f.createdAt)}
                </small>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </aside>
  );
}
