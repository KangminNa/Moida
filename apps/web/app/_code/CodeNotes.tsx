'use client';

import { useRef, useState } from 'react';
import { api } from '../_lib/client-api';
import { useAction } from '../_lib/use-action';
import { type CodeDesk, type CodeNote, NOTES_MAX, putNote } from './code-notes';

// 모은 줄 메모 (O3): 여러 파일의 메모를 말 하나로 Moda에게 보낸다. 일하는 중이면 덧붙인 말이 된다
export function CodeNotes({
  chat,
  notes,
  change,
  onOpen,
  onSent,
}: {
  chat: { id: string; version: number };
  notes: readonly CodeNote[];
  change: (next: (desk: CodeDesk) => CodeDesk) => void;
  onOpen: (path: string) => void;
  onSent: () => void;
}) {
  const [message, setMessage] = useState('');
  const sending = useAction();
  /** 응답을 못 받아 다시 보내도 한 번만 가게 */
  const requestId = useRef('');
  if (!requestId.current) requestId.current = crypto.randomUUID();
  const over = notes.length > NOTES_MAX;

  async function send() {
    const reply = await sending.run(
      'send',
      () =>
        api('POST', `/api/chats/${chat.id}/messages`, {
          requestId: requestId.current,
          version: chat.version,
          ...(message.trim() ? { message: message.trim() } : {}),
          notes: notes.map(({ path, line, to, quote, body }) => ({
            path,
            line,
            ...(to ? { to } : {}),
            ...(quote ? { quote } : {}),
            body,
          })),
        }),
      { done: '메모를 보냈어요', conflict: '그사이 바뀐 대화예요. 다시 눌러 주세요' },
    );
    if (!reply?.ok) return;
    change((desk) => ({ ...desk, notes: desk.notes.filter((n) => !notes.includes(n)) }));
    onSent();
  }

  return (
    <form
      className="code-notes"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <details>
        <summary>메모 {notes.length}개</summary>
        <ul>
          {notes.map((n) => (
            <li key={n.id}>
              <button type="button" className="code-notes-at" onClick={() => onOpen(n.path)}>
                {n.path.split('/').at(-1)}:{n.line}
              </button>
              <span className="clamp-1">{n.body}</span>
              <button
                type="button"
                className="ghost small"
                onClick={() => change((desk) => putNote(desk, { ...n, body: '' }))}
              >
                지우기
              </button>
            </li>
          ))}
        </ul>
      </details>
      <input
        type="text"
        value={message}
        maxLength={2000}
        placeholder="함께 보낼 말 (없어도 돼요)"
        aria-label="함께 보낼 말"
        onChange={(e) => setMessage(e.target.value)}
      />
      <button type="submit" className="cta small fit" disabled={over || sending.busy !== null}>
        {sending.busy ? '보내는 중' : 'Moda에게 보내기'}
      </button>
      {over && <p className="error">한 번에 {NOTES_MAX}개까지 보낼 수 있어요</p>}
      {sending.problem && <p className="error">{sending.problem}</p>}
    </form>
  );
}
