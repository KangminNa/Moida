'use client';

import Link from 'next/link';
import type { SessionUse, SessionUses } from '../../_session/types';

/**
 * 회차가 본 지난 세션 (C2): 시작 전 계획이 붙인 구간(prompt)과 Moda가 읽은 구간(read).
 * 읽은 것을 먼저, 붙이기만 하고 읽지 않은 것은 옅게. 누르면 그 세션의 그 줄로 간다
 */
export function ChatSeen({
  uses,
  from,
  until,
}: {
  uses: SessionUses['uses'];
  /** 회차의 시작 · 다음 회차의 시작 (그 사이의 쓰임만) */
  from: string;
  until: string | null;
}) {
  const within = uses.filter(
    (u) => String(u.at) >= from && (until === null || String(u.at) < until),
  );
  const spans = merge(within);
  if (spans.length === 0) return null;
  const read = spans.filter((s) => s.read).length;
  return (
    <details className="chat-seen">
      <summary className="chip">
        본 세션 {new Set(spans.map((s) => s.sessionId)).size}
        {read < spans.length && ` · 읽음 ${read}/${spans.length}`}
      </summary>
      <ul className="chips">
        {spans.map((s) => (
          <li key={`${s.sessionId}:${s.from}`}>
            <Link
              className={s.read ? 'chip' : 'chip faint'}
              href={`/admin/sessions/${s.sessionId}?from=${s.from}`}
              title={s.read ? '읽은 구간' : '붙이기만 한 구간'}
            >
              {s.title ?? '제목 없음'} · {s.from}~{s.to}
            </Link>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** 같은 세션의 같은 구간은 한 줄로 (붙인 뒤 읽었으면 읽음) */
function merge(uses: readonly SessionUse[]) {
  const by = new Map<
    string,
    { sessionId: string; title: string | null; from: number; to: number; read: boolean }
  >();
  for (const u of uses) {
    const key = `${u.sessionId}:${u.from}`;
    const was = by.get(key);
    by.set(key, {
      sessionId: u.sessionId,
      title: u.title,
      from: u.from,
      to: Math.max(u.to, was?.to ?? 0),
      read: (was?.read ?? false) || u.via === 'read',
    });
  }
  return [...by.values()].sort((a, b) => Number(b.read) - Number(a.read));
}
