'use client';

import { useRef, useState } from 'react';
import { type ApiReply, api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import type { ChatTurn } from '../../_task/types';
import type { Item } from '../../_workshop/types';
import { ROOMS_HREF } from '../menu';

// 회차의 결과물을 작업에 올리기 (docs/작업장.md 12.7): 대화를 열 때 고른 작업(chat.roomId)이 있으면 결과 아래에 단추 하나.
// 자동으로 올리지 않는다: 관리자가 누른다. 결과물마다 새 결과물(첫 버전)이 되고, 같은 결과물을 다시 눌러도 하나만 생긴다(requestId)
export function OutputsToRoom({
  roomId,
  outputs,
}: {
  roomId: string;
  outputs: ChatTurn['outputs'];
}) {
  const put = useAction();
  const ids = useRef(new Map<string, string>());
  const [done, setDone] = useState(false);
  if (outputs.length === 0) return null;

  async function send(): Promise<ApiReply<Item>> {
    let last: ApiReply<Item> | null = null;
    for (const o of outputs) {
      const requestId = ids.current.get(o.id) ?? crypto.randomUUID();
      ids.current.set(o.id, requestId);
      last = await api<Item>('POST', `/api/rooms/${roomId}/outputs`, { requestId, outputId: o.id });
      if (!last.ok) return last;
    }
    return last as ApiReply<Item>;
  }

  async function run() {
    const reply = await put.run('put', send, { done: `작업에 ${outputs.length}개 올림` });
    if (reply?.ok) setDone(true);
  }

  return (
    <div className="row">
      {done ? (
        <a className="ghost" href={`${ROOMS_HREF}/${roomId}`}>
          작업 열기
        </a>
      ) : (
        <button type="button" className="ghost" disabled={put.busy !== null} onClick={run}>
          {put.busy ? '올리는 중' : `작업에 올리기 (${outputs.length}개)`}
        </button>
      )}
      {put.problem && <span className="error">{put.problem}</span>}
    </div>
  );
}
