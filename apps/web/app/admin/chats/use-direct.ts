'use client';

import { useEffect } from 'react';
import { useDirectSessions } from '../../_hub/live';
import type { DirectSession } from '../../_hub/types';
import { type ApiReply, api } from '../../_lib/client-api';
import { useLiveValue } from '../../_lib/use-live';
import type { SessionLines, SessionOutline } from '../../_session/types';
import type { Takeover } from '../../_task/types';

/** 터미널의 답이 끝난 뒤 앱이 새 줄을 서버로 올릴 때까지 기다렸다가 다시 읽는다 */
const PUSHED_MS = 3000;

export type DirectView = {
  id: string;
  card: Takeover | null;
  outline: SessionOutline | null;
  /** 터미널의 지금. 앱이 꺼졌거나 오래된 세션이면 null */
  now: DirectSession | null;
  error: string | null;
};

/** 사람이 터미널에서 직접 연 세션 하나 (허브.md 5p-7): 이어서 할 자리(card.go) · 기록 · 터미널의 지금 */
export function useDirect(id: string | null): DirectView | null {
  const seen = useDirectSessions().data?.sessions ?? [];
  const card = useLiveValue<Takeover | null>(
    `direct-card:${id ?? ''}`,
    async () => (id ? api<Takeover>('GET', `/api/takeover?sessionId=${id}`) : NONE),
    null,
  );
  const outline = useLiveValue<SessionOutline | null>(
    `direct-outline:${id ?? ''}`,
    async () => (id ? api<SessionOutline>('GET', `/api/sessions/${id}`) : NONE),
    null,
  );
  const go = card.data?.go;
  const now = (go && seen.find((s) => s.hubId === go.hubId && s.session === go.session)) || null;
  const stamp = now && `${now.state}:${now.at}`;
  const { reload } = card;
  const { reload: reread } = outline;
  useEffect(() => {
    if (!stamp) return;
    const timer = setTimeout(() => void Promise.all([reload(), reread()]), PUSHED_MS);
    return () => clearTimeout(timer);
  }, [stamp, reload, reread]);
  if (!id) return null;
  return { id, card: card.data, outline: outline.data, now, error: card.error ?? outline.error };
}

const NONE = { ok: true, data: null } as const;

/** 끝 줄까지 count줄. 줄이 길면 서버가 나눠 준다: 끝에 닿을 때까지 이어 읽는다 */
export function useStoryLines(id: string, end: number | null, count: number) {
  return useLiveValue<SessionLines['lines'] | null>(
    `direct-lines:${id}:${end ?? ''}:${count}`,
    async () => {
      if (end === null) return NONE;
      const lines: SessionLines['lines'][number][] = [];
      for (let from: number | null = Math.max(1, end - count + 1); from !== null && from <= end; ) {
        const page: ApiReply<SessionLines> = await api<SessionLines>(
          'GET',
          `/api/sessions/${id}/lines?from_seq=${from}`,
        );
        if (!page.ok) return page;
        lines.push(...page.data.lines);
        const next: number | null = page.data.nextSeq;
        from = next !== null && next > from ? next : null;
      }
      return { ok: true, data: lines.filter((l) => l.seq <= end) };
    },
    null,
  );
}
