'use client';

import { useEffect, useState } from 'react';
import type { LiveTask } from './types';

/** 끊긴 뒤 다시 여는 간격 (서버가 오류로 답해 브라우저가 다시 잇기를 포기했을 때) */
const REOPEN_MS = [1_000, 3_000, 10_000];

// 대화의 실시간 보기 (2026-12-10, "채팅이 자꾸 끊겨 · 생각하는 거 작업하는 거 보게"): 도는 일마다 쓰는 중인 답 · 생각 · 하는 일.
// 서버가 판이 바뀔 때마다 통째로 보낸다(사건 live). 남는 것이 아니라 지나가는 모습이라 REST로 다시 읽지 않는다:
// 끊겼다 이어지면 서버가 지금 판을 처음에 다시 보낸다. on이 false면(대화에 도는 일이 없음) 열지 않는다.
export function useChatLive(chatId: string, on: boolean): readonly LiveTask[] {
  const [tasks, setTasks] = useState<readonly LiveTask[]>([]);
  useEffect(() => {
    if (!on || typeof EventSource === 'undefined') {
      setTasks([]);
      return;
    }
    let source: EventSource | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let fails = 0;
    const open = () => {
      const next = new EventSource(`/api/chats/${chatId}/live`);
      source = next;
      next.addEventListener('live', (e) => {
        fails = 0;
        const data = JSON.parse((e as MessageEvent<string>).data) as { tasks: LiveTask[] };
        // 러너가 일을 끝내며 보낸 빈 모습은 거둔 것
        setTasks(data.tasks.filter((t) => t.text || t.thinking || t.doing));
      });
      next.onerror = () => {
        if (next.readyState !== EventSource.CLOSED) return; // 브라우저가 다시 잇는다
        next.close();
        timer = setTimeout(open, REOPEN_MS[Math.min(fails++, REOPEN_MS.length - 1)]);
      };
    };
    open();
    return () => {
      source?.close();
      clearTimeout(timer);
      setTasks([]);
    };
  }, [chatId, on]);
  return tasks;
}
