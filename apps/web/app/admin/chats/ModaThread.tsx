'use client';

import { type ReactNode, useMemo, useState } from 'react';
import type { DraftRef } from '../../_task/chat-draft';
import { CHAT_NEEDS_ME, CHAT_STATE } from '../../_task/labels';
import { useChats } from '../../_task/live';
import type { ChatSummary } from '../../_task/types';
import { Icon } from '../../_ui/Icon';
import { CHATS_HREF } from '../menu';
import { ChatBrowser, ChatTasksProvider } from './ChatBrowser';
import type { ChatMessageBody } from './ChatForm';
import { ChatNewPanel } from './ChatNewPanel';
import { ChatThreadPanel } from './ChatThreadPanel';

/** 위에 접어 보이는 지난 대화 수 (더 있으면 "이전 대화 더 보기") */
const PAST_SHOWN = 4;

// Moda 화면 (콘솔 U4a 2026-12-07, docs/작업장.md 19.11): 대화 목록 없이 Moda와의 대화 하나처럼 보인다.
// 서버는 그대로다 (대화 하나 = 프로젝트 하나, GET api/chats): 최근에 움직인 대화가 아래에 펼쳐지고, 그 위의 대화들은
// 구분선("── 이름 ──")으로 접혀 있다가 누르면 그 대화가 펼쳐진다. 입력 위의 칩이 지금 이어 말할 대화이고,
// 칩의 ×를 누르면 새 대화(= 새 프로젝트)로 보낸다. 브라우저 · Penpot 화면의 오른쪽 칸도 이 화면이다 (prepare로 참조를 붙인다).
export function ModaThread({
  initial,
  draft,
  roomId = null,
  projectId = null,
  address = true,
  prepare,
  newChip,
  beside = true,
}: {
  /** 펼칠 대화. 없으면(undefined) 가장 최근 것, null이면 새 대화부터 */
  initial?: string | null;
  draft?: { text: string; refs: readonly DraftRef[] };
  roomId?: string | null;
  projectId?: string | null;
  /** 고른 대화를 주소(/admin/chats/<id>)에도 남긴다. 다른 화면의 오른쪽 칸이면 false */
  address?: boolean;
  /** 새 회차를 보내기 직전에 메시지를 고친다 (브라우저 창의 이 화면 참조, B3) */
  prepare?: (body: ChatMessageBody) => Promise<ChatMessageBody | null>;
  /** 칩 줄에 함께 둘 것 (브라우저의 "이 화면" 칩) */
  newChip?: ReactNode;
  /** 브라우저 일의 화면을 옆 칸에 연다. 브라우저 창 안이면 false (그 창이 브라우저다) */
  beside?: boolean;
}) {
  const list = useChats();
  const [picked, setPicked] = useState<string | null | undefined>(initial);
  const [more, setMore] = useState(false);
  const chats = useMemo(
    () => [...(list.data?.chats ?? [])].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [list.data],
  );
  const latest = chats[0] ?? null;
  const current = picked === undefined ? (latest?.id ?? null) : picked;
  const here = chats.find((c) => c.id === current) ?? null;
  const others = chats.filter((c) => c.id !== current);
  const past = (more ? others : others.slice(0, PAST_SHOWN)).reverse();

  function pick(id: string | null) {
    setPicked(id);
    if (address) window.history.replaceState(null, '', id ? `${CHATS_HREF}/${id}` : '/admin');
  }

  if (!list.data && picked === undefined)
    return list.error ? (
      <p className="error">{list.error}</p>
    ) : (
      <p className="label-mono loading">불러오는 중…</p>
    );

  const chips = (
    <div className="moda-chips">
      {current ? (
        <span className="moda-chip" title="이 프로젝트에 이어 말해요">
          <Icon name="store" />
          <span className="clamp-1">{here?.title ?? '이 대화'}</span>
          <button
            type="button"
            className="moda-chip-x"
            aria-label="새 프로젝트로 보내기"
            title="새 프로젝트로 보내기"
            onClick={() => pick(null)}
          >
            <Icon name="x" />
          </button>
        </span>
      ) : (
        latest && (
          <button type="button" className="moda-chip ghost" onClick={() => pick(latest.id)}>
            <Icon name="back" />
            <span className="clamp-1">{latest.title}에 이어 말하기</span>
          </button>
        )
      )}
      {newChip}
    </div>
  );

  return (
    <div className="chat-panes">
      <ChatTasksProvider
        chat={current}
        render={(view) => (beside ? <ChatBrowser ids={view.ids} team={view.team} /> : null)}
      >
        <div className="chat-pane moda-thread">
          {others.length > 0 && (
            <nav className="moda-past" aria-label="지난 대화">
              {!more && others.length > PAST_SHOWN && (
                <button type="button" className="ghost small" onClick={() => setMore(true)}>
                  이전 대화 {others.length - PAST_SHOWN}개 더 보기
                </button>
              )}
              {past.map((c) => (
                <PastLine key={c.id} chat={c} onPick={() => pick(c.id)} />
              ))}
              <a className="moda-trash" href={`${CHATS_HREF}/trash`}>
                휴지통
              </a>
            </nav>
          )}
          {current ? (
            <ChatThreadPanel
              key={current}
              id={current}
              prepare={prepare}
              onGone={() => pick(null)}
              chips={chips}
            />
          ) : (
            <ChatNewPanel
              key={`${draft?.text ?? ''}|${roomId}|${projectId}`}
              draft={draft}
              roomId={roomId}
              projectId={projectId}
              prepare={prepare}
              chips={chips}
              onStarted={(id) => {
                pick(id);
                void list.reload();
              }}
            />
          )}
        </div>
      </ChatTasksProvider>
    </div>
  );
}

/** 접힌 지난 대화 한 줄: "── 이름 ──". 나를 기다리면(승인 · 질문) 빨간 점과 상태 */
function PastLine({ chat, onPick }: { chat: ChatSummary; onPick: () => void }) {
  const needsMe = CHAT_NEEDS_ME.includes(chat.state);
  return (
    <button type="button" className="moda-divider" onClick={onPick}>
      <span className="clamp-1">{chat.title}</span>
      {needsMe && (
        <small className="moda-divider-state">
          <span className="dot" aria-hidden="true" />
          {CHAT_STATE[chat.state] ?? chat.state}
        </small>
      )}
    </button>
  );
}
