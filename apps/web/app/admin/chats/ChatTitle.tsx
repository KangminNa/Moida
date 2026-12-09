'use client';

import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import type { Chat } from '../../_task/types';

// 대화 화면 위의 이름 (2026-12-07): 누르면 이름을 바꾼다. 대화를 프로젝트로 열었으면(일반 프로젝트) 서버가 그 프로젝트 이름도 함께 바꾼다.
// 옆 칸 목록의 ⋯ › 이름 바꾸기와 같은 API (PATCH api/chats/:id/arrange)
export function ChatTitle({ chat, onChanged }: { chat: Chat; onChanged: () => void }) {
  const action = useAction();
  const rename = () => {
    const title = window.prompt('대화 이름', chat.title)?.trim();
    if (!title || title === chat.title) return;
    void action.run(
      'rename',
      () => api('PATCH', `/api/chats/${chat.id}/arrange`, { version: chat.version, title }),
      {
        done: '이름을 바꿨어요',
        reload: onChanged,
        conflict: '그사이 바뀐 대화예요. 다시 눌러 주세요',
      },
    );
  };
  return (
    <h1 className="clamp-1">
      <button
        type="button"
        className="chat-title"
        title="눌러서 이름 바꾸기"
        disabled={action.busy !== null}
        onClick={rename}
      >
        {chat.title}
      </button>
      {action.problem && <small className="error">{action.problem}</small>}
    </h1>
  );
}
