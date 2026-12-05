'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useState } from 'react';
import { Screen } from '../../_plugins/installed/browser-tabs/Screen';
import type { Tab } from '../../_plugins/installed/browser-tabs/screen-feed';
import {
  screenable,
  screenLabel,
  screenRef,
} from '../../_plugins/installed/browser-tabs/screen-here';
import { callFor, packageOf } from '../../_plugins/packages';
import { useChats } from '../../_task/live';
import { Icon } from '../../_ui/Icon';
import { useNotify } from '../../_ui/notify';
import type { ChatMessageBody } from '../chats/ChatForm';
import { ChatNewPanel } from '../chats/ChatNewPanel';
import { ChatThreadPanel } from '../chats/ChatThreadPanel';
import { BROWSER_HREF, BROWSER_PLUGIN } from '../menu';

const browserCall = callFor(BROWSER_PLUGIN);

// 브라우저 창 (B2-2): 사람은 가운데 서버 브라우저에서 일하고, 대화는 오른쪽에 떠 있는 칸에서 한다.
// 칸은 대화 화면 그대로(ChatThreadPanel)라 결과 카드 · 승인도 여기서 정한다. 접으면 화면이 창 가득.
// 위의 고르기로 최근 대화를 열거나 새 대화를 시작한다 (새 대화는 만든 뒤에도 이 칸에 남는다).
// 이 화면에서 해 줘 (B3, 2026-12-05): 대화 칸 위의 칩 "이 화면: <탭>"이 켜져 있으면(기본) 새 회차에 지금 탭을 참조로 붙인다.
// 보낼 때 서버가 그 탭의 사이트를 찾거나 만들고, 대표가 browse로 맡기면 그 사이트 일이 그 탭에서 이어 한다
export function BrowserPanel({ chatId }: { chatId: string | null }) {
  const router = useRouter();
  const chats = useChats();
  const notify = useNotify();
  const [folded, setFolded] = useState(false);
  const [here, setHere] = useState<Tab | null>(null);
  const [useHere, setUseHere] = useState(true);
  const onTab = useCallback((tab: Tab | null) => setHere(tab), []);
  const pointed = useHere && screenable(here) ? here : null;

  /** 보내기 직전: 칩이 켜져 있으면 지금 탭을 이 화면 참조로 붙인다 (사이트를 못 정하면 보내지 않는다) */
  async function prepare(body: ChatMessageBody): Promise<ChatMessageBody | null> {
    if (!pointed) return body;
    const made = await screenRef(browserCall, pointed);
    if (!made.ok) {
      notify(`이 화면을 붙이지 못했어요: ${made.message}`);
      return null;
    }
    return { ...body, refs: [...(body.refs ?? []), made.ref] };
  }

  function openChat(id: string | null) {
    router.replace(id ? `${BROWSER_HREF}?chat=${id}` : BROWSER_HREF);
  }

  if (!packageOf(BROWSER_PLUGIN))
    return <p className="rows-empty">서버 브라우저 패키지가 꺼져 있어요</p>;

  const list = chats.data?.chats ?? [];
  return (
    <div className={folded ? 'browser-window folded' : 'browser-window'}>
      <Screen call={browserCall} full onTab={onTab} />
      {folded ? (
        <button type="button" className="browser-chat-open" onClick={() => setFolded(false)}>
          <Icon name="chat" />
          대화
        </button>
      ) : (
        <aside className="browser-chat" aria-label="대화">
          <div className="browser-chat-bar">
            <select
              className="input"
              aria-label="대화 고르기"
              value={chatId ?? ''}
              onChange={(e) => openChat(e.target.value || null)}
            >
              <option value="">새 대화</option>
              {chatId && !list.some((c) => c.id === chatId) && (
                <option value={chatId}>지금 대화</option>
              )}
              {list.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title || '제목 없는 대화'}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="icon-button"
              aria-label="대화 접기"
              title="대화 접기"
              onClick={() => setFolded(true)}
            >
              <Icon name="x" />
            </button>
          </div>
          {screenable(here) && (
            <div className="browser-here">
              {useHere ? (
                <span className="chip">
                  이 화면: {screenLabel(here)}
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="이 화면 빼기"
                    title="이 화면 빼기"
                    onClick={() => setUseHere(false)}
                  >
                    <Icon name="x" />
                  </button>
                </span>
              ) : (
                <button type="button" className="chip" onClick={() => setUseHere(true)}>
                  이 화면 넣기
                </button>
              )}
            </div>
          )}
          <div className="browser-chat-body">
            {chatId ? (
              <ChatThreadPanel
                key={chatId}
                id={chatId}
                onGone={() => openChat(null)}
                prepare={prepare}
              />
            ) : (
              <ChatNewPanel onStarted={openChat} prepare={prepare} />
            )}
          </div>
        </aside>
      )}
    </div>
  );
}
