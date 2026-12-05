'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { Screen } from '../../_plugins/installed/browser-tabs/Screen';
import { callFor, packageOf } from '../../_plugins/packages';
import { useChats } from '../../_task/live';
import { Icon } from '../../_ui/Icon';
import { ChatNewPanel } from '../chats/ChatNewPanel';
import { ChatThreadPanel } from '../chats/ChatThreadPanel';
import { BROWSER_HREF, BROWSER_PLUGIN } from '../menu';

const browserCall = callFor(BROWSER_PLUGIN);

// 브라우저 창 (B2-2): 사람은 가운데 서버 브라우저에서 일하고, 대화는 오른쪽에 떠 있는 칸에서 한다.
// 칸은 대화 화면 그대로(ChatThreadPanel)라 결과 카드 · 승인도 여기서 정한다. 접으면 화면이 창 가득.
// 위의 고르기로 최근 대화를 열거나 새 대화를 시작한다 (새 대화는 만든 뒤에도 이 칸에 남는다).
// 대화의 말을 지금 탭에 묶는 것("이 화면에서 해 줘")은 B3에서 서버와 함께 만든다
export function BrowserPanel({ chatId }: { chatId: string | null }) {
  const router = useRouter();
  const chats = useChats();
  const [folded, setFolded] = useState(false);

  function openChat(id: string | null) {
    router.replace(id ? `${BROWSER_HREF}?chat=${id}` : BROWSER_HREF);
  }

  if (!packageOf(BROWSER_PLUGIN))
    return <p className="rows-empty">서버 브라우저 패키지가 꺼져 있어요</p>;

  const list = chats.data?.chats ?? [];
  return (
    <div className={folded ? 'browser-window folded' : 'browser-window'}>
      <Screen call={browserCall} full />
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
          <div className="browser-chat-body">
            {chatId ? (
              <ChatThreadPanel key={chatId} id={chatId} onGone={() => openChat(null)} />
            ) : (
              <ChatNewPanel onStarted={openChat} />
            )}
          </div>
        </aside>
      )}
    </div>
  );
}
