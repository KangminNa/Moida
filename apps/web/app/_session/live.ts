'use client';

import { useAdminValue } from '../_account/team';
import { type ApiReply, api } from '../_lib/client-api';
import { useLiveValue } from '../_lib/use-live';
import type {
  SessionFolders,
  SessionLines,
  SessionList,
  SessionNotes,
  SessionOutline,
  SessionPlanStats,
  SessionRules,
  SessionTrail,
  SessionUses,
  SessionWithheld,
} from './types';

// 세션 화면의 읽기 (S1f). 세션에는 변경 신호가 없어 처음과 다시 읽기에만 읽는다 (topics null)

/** 첫 초대 전에 보일 것: 모인 세션 수와 폴더 (O5a) */
export function useSessionFolders() {
  return useAdminValue(
    'session-folders',
    () => api<SessionFolders>('GET', '/api/sessions/folders'),
    null,
  );
}

/** 목록: 거르기(q · tool · origin · device의 쿼리)로 pages쪽까지 이어 읽는다 */
export function useSessionList(query: string, pages: () => number) {
  return useLiveValue(`sessions:${query}`, () => readPages(query, pages()), null);
}

async function readPages(query: string, pages: number): Promise<ApiReply<SessionList>> {
  const path = query ? `/api/sessions?${query}` : '/api/sessions';
  const join = query ? '&' : '?';
  let reply = await api<SessionList>('GET', path);
  for (let i = 1; i < pages && reply.ok && reply.data.next; i++) {
    const before: SessionList = reply.data;
    const more = await api<SessionList>('GET', `${path}${join}cursor=${before.next}`);
    reply = more.ok
      ? { ok: true, data: { ...more.data, sessions: [...before.sessions, ...more.data.sessions] } }
      : more;
  }
  return reply;
}

/** 세션 하나의 카드 · 하위 세션 · 목차 */
export function useSessionOutline(id: string) {
  return useLiveValue(
    `session:${id}`,
    () => api<SessionOutline>('GET', `/api/sessions/${id}`),
    null,
  );
}

/** 줄 200개: from은 줄 번호나 'resume'(이어 읽을 자리) */
export function useSessionLines(id: string, from: number | 'resume') {
  const q = from === 'resume' ? 'from=resume' : `from_seq=${from}`;
  return useLiveValue(
    `session-lines:${id}:${q}`,
    () => api<SessionLines>('GET', `/api/sessions/${id}/lines?${q}`),
    null,
  );
}

/** 대상 하나("file:a.ts")의 이력: 세션을 가로질러 회차마다 (C1). target이 null이면 읽지 않는다 */
export function useSessionTrail(target: string | null) {
  return useLiveValue(
    `session-trail:${target ?? ''}`,
    async (): Promise<ApiReply<SessionTrail>> =>
      target === null
        ? { ok: true, data: { target: '', events: [] } }
        : api<SessionTrail>('GET', `/api/sessions/trail?target=${encodeURIComponent(target)}`),
    null,
  );
}

/**
 * 대화 하나가 본 세션 (C2): 시작 전 계획이 붙인 회차(prompt) · Moda가 읽은 회차(read).
 * 세션에는 변경 신호가 없어 stamp(회차 수 · 마지막 끝난 때)가 바뀔 때 다시 읽는다
 */
export function useChatSessionUses(chatId: string, stamp: string) {
  return useLiveValue(
    `session-uses:${chatId}:${stamp}`,
    () => api<SessionUses>('GET', `/api/sessions/uses?chat_id=${chatId}`),
    null,
  );
}

/** 계획 성적 (C3c): 일 종류(chat · code · browser)마다 */
export function usePlanStats(kind: string) {
  return useAdminValue(
    `session-plan-stats:${kind}`,
    () => api<SessionPlanStats>('GET', `/api/sessions/plan-stats?for=${kind}`),
    null,
  );
}

/** 사람의 AI 도구에 보내지 않는 세션 (F3) */
export function useWithheld() {
  return useAdminValue(
    'session-withheld',
    () => api<SessionWithheld>('GET', '/api/sessions/withheld'),
    null,
  );
}

/** 세션 하나의 결론 (docs/세션.md 13장) */
export function useSessionNotes(id: string) {
  return useLiveValue(
    `session-notes:${id}`,
    () => api<SessionNotes>('GET', `/api/sessions/${id}/notes`),
    null,
  );
}

/** 되풀이된 지적의 규칙: 내 것과 팀 것 (docs/세션.md 12장) */
export function useSessionRules() {
  return useLiveValue('session-rules', () => api<SessionRules>('GET', '/api/session-rules'), null);
}
