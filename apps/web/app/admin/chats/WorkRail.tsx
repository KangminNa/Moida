'use client';

import { useState } from 'react';
import { useTeam } from '../../_account/team';
import { useDirectSessions } from '../../_hub/live';
import type { ChatSummary, ProjectList } from '../../_task/types';
import { Icon } from '../../_ui/Icon';
import { DirectSessionItem } from './DirectSessionItem';
import { directShown, withDirect } from './direct-rail';
import { WorkRow } from './WorkRow';
import {
  computerName,
  type RailBy,
  railFind,
  railGroups,
  railShown,
  type WorkPlace,
} from './work-rail';

// 작업 화면의 왼쪽 세션 목록 (C2 2026-12-18, O1 2026-12-22): 찾기 · 새 세션 아래에 컴퓨터 › 프로젝트 › 세션.
// 상태로 묶을 수도 있다. 끝난 세션은 묶음마다 몇 개만 펴 두고 나머지는 "더 보기".
// 컴퓨터로 묶으면 사람이 터미널에서 직접 연 세션(허브.md 5p-4)도 그 컴퓨터 아래에 둔다.
// 그 컴퓨터가 확인을 기다리면 컴퓨터 줄에 적는다 (확인은 그 컴퓨터 앞의 사람만 푼다)
export function WorkRail({
  chats,
  hubs,
  projects,
  at,
  open,
  by,
  onBy,
  onPick,
  onNew,
  first = null,
}: {
  chats: readonly ChatSummary[] | null;
  hubs: readonly WorkPlace[];
  projects: ProjectList['items'];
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
  /** 끝난 세션까지 편 묶음 */
  const [more, setMore] = useState<readonly string[]>([]);
  const team = useTeam();
  const seen = directShown(useDirectSessions().data?.sessions ?? [], find);
  const direct = by === 'pc' ? seen : [];
  const groups = withDirect(
    railGroups(railFind(chats ?? [], find), by, hubs, projects, first, team.people),
    direct,
    first,
  );
  const hubOwner = (id: string) => {
    const hub = hubs.find((h) => h.id === id);
    return hub ? team.ownerOf(hub.ownerId) : null;
  };
  const confirming = (id: string) =>
    (hubs.find((h) => h.id === id)?.now?.waiting as { for?: unknown } | null)?.for === 'confirm';
  return (
    <nav className="work-rail" aria-label="세션">
      <div className="work-find">
        <Icon name="search" />
        <input
          type="search"
          aria-label="세션 찾기"
          placeholder="세션 찾기"
          value={find}
          onChange={(e) => setFind(e.target.value)}
        />
        <kbd>⌘K</kbd>
      </div>
      <div className="work-rail-head">
        <h2>세션</h2>
        <select
          className="work-by"
          aria-label="묶는 기준"
          value={by}
          onChange={(e) => onBy(e.target.value as RailBy)}
        >
          <option value="pc">컴퓨터별</option>
          <option value="state">상태별</option>
          {team.many && <option value="who">사람별</option>}
        </select>
        <button
          type="button"
          className="icon-button"
          aria-label="새 세션"
          title="새 세션 · Alt N"
          onClick={onNew}
        >
          <Icon name="plus" />
        </button>
      </div>
      {chats === null && <p className="label-mono loading">불러오는 중…</p>}
      {chats?.length === 0 && groups.length === 0 && <p className="rows-empty">아직 세션 없음</p>}
      {chats && chats.length > 0 && groups.length === 0 && (
        <p className="rows-empty">맞는 세션 없음</p>
      )}
      {groups.map((g) => (
        <section key={g.key} className="work-group">
          <h3 className={by === 'state' ? undefined : 'work-pc-line'}>
            {by === 'pc' && <Icon name={g.key === 'server' ? 'runner' : 'device'} />}
            {by === 'who' && <Icon name="user" />}
            <span className="clamp-1">{g.name}</span>
            {by === 'pc' && hubOwner(g.key) && <span className="work-chip">{hubOwner(g.key)}</span>}
            {first && g.key === first && <span className="work-chip">이 컴퓨터</span>}
            {by === 'pc' && confirming(g.key) && <span className="work-chip wait">확인 필요</span>}
            <small>{g.count}</small>
          </h3>
          {g.direct.length > 0 && (
            <ul>
              {g.direct.map((s) => (
                <li key={`${s.tool}/${s.session}`}>
                  <DirectSessionItem session={s} as="row" />
                </li>
              ))}
            </ul>
          )}
          {g.parts.map((p) => {
            const key = `${g.key}/${p.key}`;
            const rows = more.includes(key) ? p.rows : railShown(p.rows, at);
            const hidden = p.rows.length - rows.length;
            return (
              <div key={key}>
                {p.name && (
                  <h4 title={p.key}>
                    <Icon name="folder" />
                    <span className="clamp-1">{p.name}</span>
                  </h4>
                )}
                <ul>
                  {rows.map((c) => (
                    <li key={c.id}>
                      <WorkRow
                        chat={c}
                        place={by === 'pc' ? null : computerName(c.targetHubId, hubs)}
                        owner={by === 'who' ? null : team.ownerOf(c.ownerId)}
                        on={c.id === at}
                        open={open.includes(c.id)}
                        onPick={() => onPick(c.id)}
                      />
                    </li>
                  ))}
                </ul>
                {hidden > 0 && (
                  <button
                    type="button"
                    className="work-more"
                    onClick={() => setMore((m) => [...m, key])}
                  >
                    끝난 세션 {hidden}개 더 보기
                  </button>
                )}
              </div>
            );
          })}
        </section>
      ))}
    </nav>
  );
}
