'use client';

import { MarkdownText } from '../../_task/MarkdownText';
import type { LiveTask } from '../../_task/types';

// 쓰는 중인 답 (실시간 보기, 2026-12-10): 회차의 일이 지금 쓰는 글 · 생각(접힘)과 그 아래 에이전트들이 하는 일 한 줄씩.
// 남는 것이 아니다: 회차가 끝나면 서버의 답(Reply)으로 바뀐다. faint는 검토 루프가 도는 동안의 초안 (흐리게)
export function ChatLiveDraft({
  tasks,
  taskId,
  faint = false,
}: {
  tasks: readonly LiveTask[];
  /** 회차의 일 (그 밖의 일은 아래 에이전트의 한 줄로) */
  taskId: string;
  faint?: boolean;
}) {
  const mine = tasks.find((t) => t.taskId === taskId) ?? null;
  const others = tasks.filter((t) => t.taskId !== taskId && t.doing);
  if (!mine && others.length === 0) return null;
  return (
    <div className={faint ? 'chat-live faint' : 'chat-live'}>
      {mine?.thinking && (
        <details className="chat-thinking">
          <summary>생각 보기</summary>
          <p>{mine.thinking}</p>
        </details>
      )}
      {mine?.text && (
        <div className="chat-live-text" aria-live="off">
          {faint && <small className="note">초안</small>}
          <MarkdownText text={mine.text} />
          <span className="chat-caret" aria-hidden="true" />
        </div>
      )}
      {others.length > 0 && (
        <ul className="chat-live-team">
          {others.map((t) => (
            <li key={t.taskId}>
              <b>{t.agentName || '에이전트'}</b> {t.doing}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
