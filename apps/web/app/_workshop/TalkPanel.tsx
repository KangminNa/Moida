'use client';

import { useEffect } from 'react';
import { api } from '../_lib/client-api';
import { useAction } from '../_lib/use-action';
import { when } from '../_task/labels';
import { MarkdownText } from '../_task/MarkdownText';
import { TALK_CLOSED_LABELS } from './labels';
import { useTalk } from './live';
import { TalkForm } from './TalkForm';

/** 일하는 중에 다시 읽는 간격 (회원 화면은 변경 신호를 받지 않는다) */
const POLL_MS = 5000;

// 회원의 대화 (작업장 W3c, docs/작업장.md 14.3): 대화 권한의 회원이 이 작업에 대해 Moda 에이전트와 직접 말한다.
// 보이는 것은 내 말 · 답 · 일하는 중뿐이다 (하위 작업 · 검토는 관리자의 콘솔에서)
export function TalkPanel({ roomId, open }: { roomId: string; open: boolean }) {
  const talk = useTalk(roomId);
  const send = useAction();
  const busy = talk.data?.busy === true;
  const { reload, data } = talk;

  // 일하는 중이면 읽을 때마다 다음 읽기를 건다 (답이 오면 멈춘다)
  useEffect(() => {
    if (data?.busy !== true) return;
    const timer = setTimeout(() => void reload(), POLL_MS);
    return () => clearTimeout(timer);
  }, [data, reload]);

  function submit(text: string) {
    void send.run(
      'talk',
      () => api('POST', `/api/rooms/${roomId}/talk`, { requestId: crypto.randomUUID(), text }),
      { reload },
    );
  }

  const closed = talk.data?.closed ?? null;
  return (
    <div className="stack">
      {talk.error && <p className="error">{talk.error}</p>}
      {talk.data === null ? (
        !talk.error && <p className="label-mono loading">불러오는 중…</p>
      ) : talk.data.lines.length === 0 ? (
        <p className="rows-empty">이 작업에 대해 Moda 에이전트에게 말을 걸어 보세요</p>
      ) : (
        <ul className="list" aria-label="대화">
          {talk.data.lines.map((line) => (
            <li key={`${line.from}:${line.at}`} className="list-cell">
              <div className="item-main">
                <small>
                  {line.from === 'member' ? '나' : 'Moda 에이전트'} · {when(line.at)}
                </small>
                {line.from === 'member' ? (
                  <span className="pre-wrap">{line.text}</span>
                ) : (
                  <MarkdownText text={line.text} />
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      {busy && <p className="label-mono loading">Moda 에이전트가 일하는 중…</p>}
      {closed ? (
        <p className="note">{TALK_CLOSED_LABELS[closed] ?? '지금은 대화할 수 없어요'}</p>
      ) : (
        open && (
          <TalkForm
            key={send.done ?? 'talk'}
            busy={send.busy !== null}
            working={busy}
            problem={send.problem}
            onSubmit={submit}
          />
        )
      )}
    </div>
  );
}
