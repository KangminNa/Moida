'use client';

import { useState } from 'react';
import type { Hub } from '../../_hub/types';
import { ago } from '../../_lib/time-ago';
import type { ChatSummary } from '../../_task/types';
import { Icon } from '../../_ui/Icon';
import { folderName } from './ChatFolderPick';
import { isWaiting, type RailBy, railFind, railGroups } from './work-rail';

/** 세션의 컴퓨터 이름 (없는 허브면 "없는 컴퓨터") */
export function computerName(targetHubId: string | null, hubs: readonly Hub[]): string {
  if (!targetHubId) return '서버';
  return hubs.find((h) => h.id === targetHubId)?.name ?? '없는 컴퓨터';
}

// 작업 화면의 왼쪽 세션 줄 (C2 2026-12-18, 다시 그리기 같은 날): 위에 찾기 칸 · 새 세션(＋),
// 묶음(상태 또는 컴퓨터, 묶기 고르기)마다 상태 점 · 제목 · 지난 시간 · 컴퓨터 칩 · 마지막 한 줄.
// 그 컴퓨터가 확인을 기다리면 칩을 칠한다 (확인은 그 컴퓨터 앞의 사람만 푼다)
export function WorkRail({
  chats,
  hubs,
  at,
  open,
  by,
  onBy,
  onPick,
  onNew,
  first = null,
}: {
  chats: readonly ChatSummary[] | null;
  hubs: readonly Hub[];
  at: string | null;
  open: readonly string[];
  /** 묶는 기준 (Alt ↑↓의 차례도 이것을 따른다) */
  by: RailBy;
  onBy: (by: RailBy) => void;
  onPick: (id: string) => void;
  onNew: () => void;
  /** 컴퓨터로 묶을 때 맨 위의 허브 (?pc=) */
  first?: string | null;
}) {
  const [find, setFind] = useState('');
  const confirming = new Set(
    hubs
      .filter((h) => (h.now?.waiting as { for?: unknown } | null)?.for === 'confirm')
      .map((h) => h.id),
  );
  const groups = railGroups(railFind(chats ?? [], find), by, hubs, first);
  return (
    <nav className="work-rail" aria-label="세션">
      <button type="button" className="work-new" title="새 세션 · /new" onClick={onNew}>
        <Icon name="plus" />
        <span>새 세션</span>
        <kbd>Alt N</kbd>
      </button>
      <input
        className="input small"
        type="search"
        aria-label="세션 찾기"
        placeholder="세션 찾기 · ⌘K"
        value={find}
        onChange={(e) => setFind(e.target.value)}
      />
      <label className="work-by">
        묶기
        <select className="pick" value={by} onChange={(e) => onBy(e.target.value as RailBy)}>
          <option value="state">상태</option>
          <option value="pc">컴퓨터</option>
        </select>
      </label>
      {chats === null && <p className="label-mono loading">불러오는 중…</p>}
      {chats?.length === 0 && <p className="rows-empty">아직 세션 없음</p>}
      {chats && chats.length > 0 && groups.length === 0 && (
        <p className="rows-empty">맞는 세션 없음</p>
      )}
      {groups.map((g) => (
        <section key={g.key} className="work-group">
          <h2>
            {g.name} <small>{g.rows.length}</small>
            {first && g.key === first && <span className="work-chip">이 컴퓨터</span>}
          </h2>
          <ul>
            {g.rows.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  className={
                    c.id === at ? 'work-row on' : open.includes(c.id) ? 'work-row open' : 'work-row'
                  }
                  aria-current={c.id === at ? 'true' : undefined}
                  onClick={() => onPick(c.id)}
                >
                  <span className="work-row-top">
                    <span
                      className={
                        c.state === 'working'
                          ? 'dot run'
                          : isWaiting(c.state)
                            ? 'dot wait'
                            : 'dot off'
                      }
                      aria-hidden="true"
                    />
                    <b className="clamp-1">{c.title}</b>
                    <time dateTime={c.last?.at ?? c.updatedAt}>
                      {ago(c.last?.at ?? c.updatedAt)}
                    </time>
                  </span>
                  <span className="work-row-sub">
                    {by === 'state' && (
                      <span
                        className={
                          (c.targetHubId && confirming.has(c.targetHubId)) ||
                          c.computerModa === 'off'
                            ? 'work-chip wait'
                            : 'work-chip'
                        }
                        title={
                          c.computerModa === 'off' ? '이 컴퓨터의 Moda가 꺼져 있어요' : undefined
                        }
                      >
                        {computerName(c.targetHubId, hubs)}
                        {c.workDir ? ` · ${folderName(c.workDir)}` : ''}
                        {c.computerModa === 'off' ? ' · 꺼짐' : ''}
                      </span>
                    )}
                    {by === 'pc' && c.workDir && (
                      <span className="work-chip" title={c.workDir}>
                        {folderName(c.workDir)}
                      </span>
                    )}
                    <small className="clamp-1">{c.last?.text ?? ''}</small>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </nav>
  );
}
