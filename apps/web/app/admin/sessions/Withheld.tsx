'use client';

import Link from 'next/link';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { useWithheld } from '../../_session/live';

/**
 * 보내지 않는 세션 (F3, docs/세션.md 11장): 앱에서 "다시 보내지 않기"를 누른 것. 사람의 AI 도구에만 안 가고 Moda는 그대로 본다.
 * 되돌리기는 여기서만 한다. 없으면 보이지 않는다
 */
export function Withheld() {
  const held = useWithheld();
  const undoing = useAction();
  if (held.error) return <p className="error">{held.error}</p>;
  const sessions = held.data?.sessions ?? [];
  if (sessions.length === 0) return null;
  return (
    <details className="plan-stats">
      <summary>
        <span>보내지 않는 세션 {sessions.length}</span>
        <small className="note">Claude Code · Codex에 붙이지 않아요. Moda는 그대로 봐요</small>
      </summary>
      <ul className="withheld">
        {sessions.map((s) => (
          <li key={s.sessionId}>
            <Link href={`/admin/sessions/${s.sessionId}`}>{s.title ?? '제목 없는 세션'}</Link>
            <button
              type="button"
              className="chip"
              disabled={undoing.busy !== null}
              onClick={() =>
                void undoing.run(
                  s.sessionId,
                  () =>
                    api('POST', '/api/sessions/share-undo', {
                      requestId: crypto.randomUUID(),
                      sessionId: s.sessionId,
                    }),
                  { done: '다음 질문부터 다시 보내요', reload: held.reload },
                )
              }
            >
              다시 보내기
            </button>
          </li>
        ))}
      </ul>
      {undoing.problem && <p className="error">{undoing.problem}</p>}
    </details>
  );
}
