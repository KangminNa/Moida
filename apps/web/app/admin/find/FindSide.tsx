'use client';

import Link from 'next/link';
import { api } from '../../_lib/client-api';
import { ago } from '../../_lib/time-ago';
import { useLiveValue } from '../../_lib/use-live';
import type { WebFindList, WebFindResult } from '../../_task/types';
import { Icon } from '../../_ui/Icon';
import { BROWSER_HREF } from '../menu';
import { findHref } from './find-start';
import { STATE_LABELS } from './find-states';

// 결과 화면 옆 칸 (2026-12-12): 읽은 곳(막힌 곳은 빨갛게) · 최근 찾기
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
  const blocked = sources.some((s) => s.blocked);
  return (
    <aside className="find-side">
      {sources.length > 0 && (
        <section className="find-box">
          <h2>읽은 곳</h2>
          <ul className="find-read">
            {sources.map((s) => (
              <li key={s.name} className={s.blocked ? 'no' : undefined}>
                <Icon name={s.blocked ? 'warn' : 'check'} />
                {s.name}
                <small>{s.blocked ? '막혀서 멈춤' : `${s.read}곳 읽음`}</small>
              </li>
            ))}
          </ul>
          {blocked && (
            <p className="note">
              멈춘 곳은 <Link href={BROWSER_HREF}>브라우저</Link>에서 직접 열어 봐요
            </p>
          )}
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
