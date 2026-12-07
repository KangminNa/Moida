'use client';

import { type ReactNode, useMemo, useState } from 'react';
import type { DraftRef } from '../../_task/chat-draft';
import { CHAT_NEEDS_ME, CHAT_STATE } from '../../_task/labels';
import { useChats, useProjects } from '../../_task/live';
import type { ChatSummary } from '../../_task/types';
import { Icon } from '../../_ui/Icon';
import { CHATS_HREF } from '../menu';
import { ChatBrowser, ChatTasksProvider } from './ChatBrowser';
import type { ChatMessageBody } from './ChatForm';
import { ChatNewPanel } from './ChatNewPanel';
import { ChatThreadPanel } from './ChatThreadPanel';
import { ModaProjectPick, ModaProjects } from './ModaProjects';
import { groupByProject, NO_PROJECT } from './moda-projects';

/** 위에 접어 보이는 지난 대화 수 (더 있으면 "이전 대화 더 보기") */
const PAST_SHOWN = 4;

/** 무엇을 펼쳤나: 대화 하나(그 프로젝트) · 프로젝트(chat이 undefined면 그 최근 대화, null이면 그 프로젝트의 새 대화) · 새 프로젝트 */
type Focus =
  | { kind: 'chat'; id: string }
  | { kind: 'project'; key: string; chat?: string | null }
  | { kind: 'new' };

// Moda 화면 (콘솔 U4a 2026-12-07, 프로젝트 단위는 U4d, docs/작업장.md 19.11 · 19.12): 왼쪽에 프로젝트 줄, 가운데는 고른 프로젝트의
// 대화들이다. 서버는 그대로다 (대화는 chats.project_id로 프로젝트를 가리키고 여러 대화가 함께 돈다, GET api/chats).
// 그 프로젝트의 최근 대화가 아래에 펼쳐지고 나머지는 구분선("── 이름 ──"). 입력은 늘 그 프로젝트로 가고,
// "이 프로젝트에서 새 대화"를 누르면 같은 프로젝트에 대화가 하나 더 생긴다 (앞의 대화는 계속 돈다).
// "새 프로젝트"로 보내면 서버가 프로젝트를 열어 묶는다 (ProjectStart). 브라우저 · Penpot 화면의 오른쪽 칸도 이 화면이고(address=false),
// 그 좁은 칸에서는 프로젝트 줄 대신 고르기 한 칸이다 (prepare로 참조를 붙인다).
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
  /** 펼칠 대화. 없으면(undefined) 가장 최근 프로젝트의 최근 대화, null이면 새 프로젝트부터 */
  initial?: string | null;
  draft?: { text: string; refs: readonly DraftRef[] };
  roomId?: string | null;
  /** 이 프로젝트를 골라 연다 (/admin?project=) */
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
  const projects = useProjects();
  const [focus, setFocus] = useState<Focus | undefined>(() =>
    typeof initial === 'string'
      ? { kind: 'chat', id: initial }
      : projectId
        ? {
            kind: 'project',
            key: projectId,
            chat: initial === null || draft || roomId ? null : undefined,
          }
        : initial === null || roomId || draft
          ? { kind: 'new' }
          : undefined,
  );
  const [more, setMore] = useState(false);
  const lines = useMemo(
    () => groupByProject(list.data?.chats ?? [], projects.data?.items ?? [], CHAT_NEEDS_ME),
    [list.data, projects.data],
  );

  const shown: Focus =
    focus ?? (lines[0] ? { kind: 'project', key: lines[0].key } : { kind: 'new' });
  const key =
    shown.kind === 'project'
      ? shown.key
      : shown.kind === 'chat'
        ? (lines.find((l) => l.chats.some((c) => c.id === shown.id))?.key ?? null)
        : null;
  const line = lines.find((l) => l.key === key) ?? null;
  const current =
    shown.kind === 'chat'
      ? shown.id
      : shown.kind === 'project'
        ? shown.chat === undefined
          ? (line?.chats[0]?.id ?? null)
          : shown.chat
        : null;
  const others = (line?.chats ?? []).filter((c) => c.id !== current);
  const past = (more ? others : others.slice(0, PAST_SHOWN)).reverse();
  /** 새 대화를 열 프로젝트 (프로젝트 없는 옛 대화 줄이면 새 프로젝트) */
  const newIn = key && key !== NO_PROJECT ? key : null;
  const last = line?.chats[0] ?? null;

  function go(next: Focus, chat: string | null) {
    setFocus(next);
    setMore(false);
    if (!address) return;
    const to = chat
      ? `${CHATS_HREF}/${chat}`
      : next.kind === 'project' && next.key !== NO_PROJECT
        ? `/admin?project=${next.key}`
        : '/admin';
    window.history.replaceState(null, '', to);
  }
  const pickProject = (k: string) => go({ kind: 'project', key: k }, null);
  const pickNew = () => go({ kind: 'new' }, null);

  if (!list.data && focus === undefined)
    return list.error ? (
      <p className="error">{list.error}</p>
    ) : (
      <p className="label-mono loading">불러오는 중…</p>
    );

  const chips = (
    <div className="moda-chips">
      {!address && (
        <ModaProjectPick lines={lines} current={key} onPick={pickProject} onNew={pickNew} />
      )}
      {current && key && (
        <button
          type="button"
          className="moda-chip ghost"
          title="앞의 대화는 계속 일해요"
          onClick={() =>
            go(newIn ? { kind: 'project', key: newIn, chat: null } : { kind: 'new' }, null)
          }
        >
          <Icon name="plus" />
          {newIn ? '이 프로젝트에서 새 대화' : '새 프로젝트'}
        </button>
      )}
      {!current && key && last && (
        <button
          type="button"
          className="moda-chip ghost"
          onClick={() => go({ kind: 'project', key, chat: last.id }, last.id)}
        >
          <Icon name="back" />
          <span className="clamp-1">{last.title}에 이어 말하기</span>
        </button>
      )}
      {newChip}
    </div>
  );

  return (
    <div className="chat-panes moda-home">
      {address && <ModaProjects lines={lines} current={key} onPick={pickProject} onNew={pickNew} />}
      <ChatTasksProvider
        chat={current}
        render={(view) => (beside ? <ChatBrowser ids={view.ids} team={view.team} /> : null)}
      >
        <div className="chat-pane moda-thread">
          {(others.length > 0 || (address && line)) && (
            <nav className="moda-past" aria-label="지난 대화">
              {address && line && <h2 className="moda-project-title clamp-1">{line.name}</h2>}
              {!more && others.length > PAST_SHOWN && (
                <button type="button" className="ghost small" onClick={() => setMore(true)}>
                  이전 대화 {others.length - PAST_SHOWN}개 더 보기
                </button>
              )}
              {past.map((c) => (
                <PastLine
                  key={c.id}
                  chat={c}
                  onPick={() => key && go({ kind: 'project', key, chat: c.id }, c.id)}
                />
              ))}
              {address && (
                <a className="moda-trash" href={`${CHATS_HREF}/trash`}>
                  휴지통
                </a>
              )}
            </nav>
          )}
          {current ? (
            <ChatThreadPanel
              key={current}
              id={current}
              prepare={prepare}
              onGone={() => (key ? pickProject(key) : pickNew())}
              chips={chips}
            />
          ) : (
            <ChatNewPanel
              key={`${draft?.text ?? ''}|${roomId}|${newIn}`}
              draft={draft}
              roomId={roomId}
              projectId={shown.kind === 'new' ? null : newIn}
              prepare={prepare}
              chips={chips}
              onStarted={(id) => {
                go({ kind: 'chat', id }, id);
                void list.reload();
                void projects.reload();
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
