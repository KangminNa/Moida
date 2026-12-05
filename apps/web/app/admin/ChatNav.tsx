'use client';

import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';
import { api } from '../_lib/client-api';
import { useAction } from '../_lib/use-action';
import { CHAT_NEEDS_ME, CHAT_STATE, tokens } from '../_task/labels';
import { useChats } from '../_task/live';
import type { ChatSummary } from '../_task/types';
import { Icon } from '../_ui/Icon';
import { CHAT_DRAG, mainChatOf, sideChatOf, withSide } from './chats/chat-panes';
import { CHATS_HREF } from './menu';

/** 목록에 표시를 다는 상태 (끝난 대화는 표시 없이) */
const MARKED = ['asking', 'working', 'waiting_approval', 'failed'];

// 대화 옆 칸의 목록 (2차 1-5, ChatGPT · Claude 같은 모양): 날짜별 대화. 위의 새 대화 · 접기 단추는 콘솔 틀이 그린다.
// 나에게 온 것(승인 · O-2 전에 맡기 전으로 남은 대화)은 채운 표시, 일하는 중 · 실패는 테두리 표시. 누가 맡았는지는 대화 안에서만 보인다.
// 맨 아래는 대화 휴지통 (2026-11-19 휴지통 A).
// 줄을 끌어 대화 화면에 놓거나 줄 끝의 단추로 그 대화를 옆에 연다 (2026-11-25 화면 나누기, ChatPanes).
// 옆에 연 대화가 있으면 다른 대화로 옮겨도 옆 칸은 그대로 둔다.
// 대화 관리 (Moida 2 S6): 위의 찾기 칸(제목 · 내가 보낸 메시지, 엔터로 찾는다), 고정한 대화는 맨 위 "고정" 묶음,
// 줄 끝의 ⋯에서 고정 · 이름 바꾸기 (휴지통은 대화 화면에서)
export function ChatNav({ pathname }: { pathname: string | null }) {
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const list = useChats(q);
  const chats = list.data?.chats ?? null;
  const action = useAction();
  const arrange = (c: ChatSummary, body: { title?: string; pinned?: boolean }, done: string) =>
    action.run(
      c.id,
      () =>
        api('PATCH', `/api/chats/${c.id}/arrange`, {
          version: c.version,
          ...body,
        }),
      { done, reload: list.reload, conflict: '그사이 바뀐 대화예요. 다시 눌러 주세요' },
    );
  const rename = (c: ChatSummary) => {
    const title = window.prompt('대화 이름', c.title);
    if (title !== null && title.trim() && title.trim() !== c.title)
      void arrange(c, { title: title.trim() }, '이름을 바꿨어요');
  };
  const router = useRouter();
  const here = usePathname() ?? CHATS_HREF;
  const side = sideChatOf(useSearchParams().get('side'), mainChatOf(here));
  const besideHere = (id: string) => sideChatOf(id, mainChatOf(here)) !== null;
  return (
    <nav className="chat-nav" aria-label="대화">
      <form
        className="chat-search"
        onSubmit={(e) => {
          e.preventDefault();
          setQ(typed.trim());
        }}
      >
        <input
          className="input"
          type="search"
          value={typed}
          maxLength={100}
          placeholder="대화 찾기"
          aria-label="대화 찾기 (제목 · 내가 보낸 메시지)"
          onChange={(e) => {
            setTyped(e.target.value);
            if (!e.target.value.trim()) setQ('');
          }}
        />
      </form>
      {list.error && <p className="error">{list.error}</p>}
      {action.problem && <p className="error">{action.problem}</p>}
      {chats === null ? (
        !list.error && <p className="label-mono loading">불러오는 중…</p>
      ) : chats.length === 0 ? (
        <p className="note">{q ? '찾은 대화 없음' : '아직 대화 없음'}</p>
      ) : (
        daysOf(chats).map(([day, rows]) => (
          <section key={day} className="chat-day" aria-label={day}>
            <div className="console-label">{day}</div>
            {rows.map((c) => {
              const href = `${CHATS_HREF}/${c.id}`;
              return (
                <div key={c.id} className="chat-row">
                  <a
                    className="chat-link"
                    href={withSide(href, sideChatOf(side, c.id))}
                    aria-current={pathname === href ? 'page' : undefined}
                    title={c.title}
                    draggable
                    onDragStart={(e) => e.dataTransfer.setData(CHAT_DRAG, c.id)}
                  >
                    <span className="clamp-1">{c.title}</span>
                    {c.memberId && (
                      <span className="pill" title="작업장 회원이 Moda 에이전트와 나눈 대화">
                        작업장 · 회원
                      </span>
                    )}
                    {c.tokens > 0 && (
                      <small title="이 대화가 쓴 토큰">{tokens(c.tokens)} 토큰</small>
                    )}
                    {MARKED.includes(c.state) && (
                      <span className={CHAT_NEEDS_ME.includes(c.state) ? 'pill on' : 'pill'}>
                        {CHAT_STATE[c.state] ?? c.state}
                      </span>
                    )}
                  </a>
                  <details className="chat-more">
                    <summary aria-label={`${c.title} 관리`} title="고정 · 이름 바꾸기">
                      ⋯
                    </summary>
                    <div className="chat-more-menu">
                      <button
                        type="button"
                        disabled={action.busy === c.id}
                        onClick={() =>
                          arrange(
                            c,
                            { pinned: c.pinnedAt === null },
                            c.pinnedAt === null ? '고정했어요' : '고정을 풀었어요',
                          )
                        }
                      >
                        {c.pinnedAt === null ? '고정' : '고정 풀기'}
                      </button>
                      <button
                        type="button"
                        disabled={action.busy === c.id}
                        onClick={() => rename(c)}
                      >
                        이름 바꾸기
                      </button>
                    </div>
                  </details>
                  {besideHere(c.id) && side !== c.id && (
                    <button
                      type="button"
                      className="icon-button chat-beside"
                      aria-label={`${c.title} 옆에 열기`}
                      title="옆에 열기 (끌어서 놓아도 돼요)"
                      onClick={() => router.push(withSide(here, c.id))}
                    >
                      <Icon name="panel" />
                    </button>
                  )}
                </div>
              );
            })}
          </section>
        ))
      )}
      <a
        className="chat-link"
        href={`${CHATS_HREF}/trash`}
        aria-current={pathname === `${CHATS_HREF}/trash` ? 'page' : undefined}
      >
        <span className="clamp-1">휴지통</span>
      </a>
    </nav>
  );
}

/** 고정한 대화는 "고정"에, 나머지는 마지막으로 말한 날로 묶는다: 오늘 · 어제 · 지난 7일 · 그 전 (목록은 이미 고정 → 최근 것 순서) */
function daysOf(chats: readonly ChatSummary[]): [string, ChatSummary[]][] {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const day = 24 * 60 * 60 * 1000;
  const label = (c: ChatSummary) => {
    if (c.pinnedAt !== null) return '고정';
    const at = new Date(c.updatedAt).getTime();
    if (at >= start.getTime()) return '오늘';
    if (at >= start.getTime() - day) return '어제';
    if (at >= start.getTime() - 7 * day) return '지난 7일';
    return '그 전';
  };
  const groups = new Map<string, ChatSummary[]>();
  for (const c of chats) {
    const key = label(c);
    groups.set(key, [...(groups.get(key) ?? []), c]);
  }
  return [...groups.entries()];
}
