'use client';

import type { Hub } from '../../_hub/types';
import { ago } from '../../_lib/time-ago';
import type { ChatSummary } from '../../_task/types';

/** 세션 줄의 묶음 (C2): 일하는 중 · 기다림(승인 · 맡기 전) · 끝남. 차례가 Alt ↑↓의 차례다 */
export const RAIL_GROUPS: readonly { name: string; states: readonly string[] }[] = [
  { name: '일하는 중', states: ['working'] },
  { name: '기다림', states: ['waiting_approval', 'asking'] },
  { name: '끝남', states: ['done', 'failed'] },
];

/** 레일의 차례로 세션을 늘어놓는다 (묶음 차례 → 서버 목록 차례) */
export function railOrder(chats: readonly ChatSummary[]): ChatSummary[] {
  return RAIL_GROUPS.flatMap((g) => chats.filter((c) => g.states.includes(c.state)));
}

/** 세션의 컴퓨터 이름 (없는 허브면 "없는 컴퓨터") */
export function computerName(targetHubId: string | null, hubs: readonly Hub[]): string {
  if (!targetHubId) return '서버';
  return hubs.find((h) => h.id === targetHubId)?.name ?? '없는 컴퓨터';
}

// 작업 화면의 왼쪽 세션 줄 (C2 2026-12-18): 묶음마다 제목 · 컴퓨터 칩 · 마지막 한 줄 · 지난 시간.
// 그 컴퓨터가 확인을 기다리면 칩에 점을 찍는다 (확인은 그 컴퓨터 앞의 사람만 푼다)
export function WorkRail({
  chats,
  hubs,
  at,
  open,
  onPick,
  onNew,
}: {
  chats: readonly ChatSummary[] | null;
  hubs: readonly Hub[];
  at: string | null;
  open: readonly string[];
  onPick: (id: string) => void;
  onNew: () => void;
}) {
  const confirming = new Set(
    hubs
      .filter((h) => (h.now?.waiting as { for?: unknown } | null)?.for === 'confirm')
      .map((h) => h.id),
  );
  return (
    <nav className="work-rail" aria-label="세션">
      <button type="button" className="cta work-new" onClick={onNew} title="Alt N · /new">
        + 새 세션
      </button>
      {chats === null && <p className="label-mono loading">불러오는 중…</p>}
      {chats?.length === 0 && <p className="rows-empty">아직 세션 없음</p>}
      {RAIL_GROUPS.map((g) => {
        const rows = (chats ?? []).filter((c) => g.states.includes(c.state));
        if (rows.length === 0) return null;
        return (
          <section key={g.name} className="work-group">
            <h2>
              {g.name} <small>{rows.length}</small>
            </h2>
            <ul>
              {rows.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    className={
                      c.id === at
                        ? 'work-row on'
                        : open.includes(c.id)
                          ? 'work-row open'
                          : 'work-row'
                    }
                    aria-current={c.id === at ? 'true' : undefined}
                    onClick={() => onPick(c.id)}
                  >
                    <span className="work-row-top">
                      {c.state === 'working' && <span className="dot run" aria-hidden="true" />}
                      {g.states.includes('asking') && <span className="dot" aria-hidden="true" />}
                      <b className="clamp-1">{c.title}</b>
                      <time dateTime={c.last?.at ?? c.updatedAt}>
                        {ago(c.last?.at ?? c.updatedAt)}
                      </time>
                    </span>
                    <span className="work-row-sub">
                      <span
                        className={
                          c.targetHubId && confirming.has(c.targetHubId)
                            ? 'work-chip wait'
                            : 'work-chip'
                        }
                      >
                        {computerName(c.targetHubId, hubs)}
                      </span>
                      <small className="clamp-1">{c.last?.text ?? ''}</small>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
    </nav>
  );
}
