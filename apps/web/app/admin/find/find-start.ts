'use client';

import { useRouter } from 'next/navigation';
import { useRef } from 'react';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import type { WebFind } from '../../_task/types';
import { FIND_HREF } from '../menu';

/** 찾기 하나의 결과 화면 주소 */
export function findHref(id: string): string {
  return `${FIND_HREF}?id=${id}`;
}

// 찾기 시작 (2026-12-12): 찾을 말 · 조건으로 찾기를 만들고 그 결과 화면으로 간다.
// 첫 화면의 Enter와 결과 화면의 다시 찾기 · 조건 고치기가 함께 쓴다. 리서처 에이전트가 서버 브라우저로 읽는다
export function useFindStart() {
  const action = useAction();
  const router = useRouter();
  /** 응답을 못 받아 다시 눌러도 찾기가 하나만 생기게, 만든 뒤에만 새 값으로 */
  const requestId = useRef('');
  if (!requestId.current) requestId.current = crypto.randomUUID();

  async function start(q: string, conditions: readonly string[] = []): Promise<void> {
    const reply = await action.run('find', () =>
      api<WebFind>('POST', '/api/web-finds', {
        requestId: requestId.current,
        q,
        conditions,
      }),
    );
    if (!reply?.ok) return;
    requestId.current = crypto.randomUUID();
    router.push(findHref(reply.data.id));
  }

  return { start, busy: action.busy !== null, problem: action.problem };
}
