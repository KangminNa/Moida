'use client';

import { type FormEvent, useState } from 'react';
import { api } from '../../_lib/client-api';
import { useLiveValue } from '../../_lib/use-live';
import type { SessionList } from '../../_session/types';
import type { ChatRef } from '../../_task/types';

/** 한 메시지에 넣는 세션 (서버 TaskRefs.SESSIONS_MAX와 같다) */
export const SESSION_REFS_MAX = 3;

// 참조 고르기의 지난 세션 (C4a): 제목 · 말로 찾아 세션 전체나 그 회차를 고른다.
// 고른 것은 Moda의 계획 묶음 맨 위에 들어간다 (session_plan pins). 찾기는 Enter · 찾기 단추로, 빈 글이면 최근 것부터
export function SessionRefPanel({ onPick }: { onPick: (ref: Omit<ChatRef, 'private'>) => void }) {
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const path = q ? `/api/sessions?q=${encodeURIComponent(q)}` : '/api/sessions';
  const list = useLiveValue(`ref-sessions:${q}`, () => api<SessionList>('GET', path), null);
  const sessions = (list.data?.sessions ?? []).slice(0, 12);

  function search(e: FormEvent) {
    e.preventDefault();
    setQ(typed.trim());
  }

  const pick = (id: string, title: string, n?: number) =>
    onPick({
      kind: 'session',
      id,
      title,
      url: null,
      browser: false,
      image: false,
      ...(n ? { n } : {}),
    });

  return (
    <div className="ref-search">
      <form className="row" onSubmit={search}>
        <input
          className="input small grow"
          aria-label="지난 세션 찾기"
          placeholder="제목 · 말로 찾기"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
        />
        <button type="submit" className="ghost small">
          찾기
        </button>
      </form>
      <p className="label-mono">
        고른 세션은 Moda가 맨 먼저 봐요 · 한 메시지에 {SESSION_REFS_MAX}개까지
      </p>
      {list.error && <p className="error">{list.error}</p>}
      {!list.data && !list.error && <p className="label-mono loading">불러오는 중…</p>}
      {list.data && sessions.length === 0 && <p className="note">찾은 세션 없음</p>}
      <ul className="ref-results">
        {sessions.map((s) => (
          <li key={s.id}>
            <button type="button" className="ref-result" onClick={() => pick(s.id, s.title ?? '')}>
              <span className="pill">세션</span>
              <span className="clamp-1">{s.title ?? '제목 없음'}</span>
            </button>
            {s.turns.length > 0 && (
              <ul className="chips ref-turns">
                {s.turns.map((t) => (
                  <li key={t.n}>
                    <button
                      type="button"
                      className="chip"
                      title={t.ask ?? ''}
                      onClick={() => pick(s.id, s.title ?? '', t.n)}
                    >
                      {t.n}회차
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
