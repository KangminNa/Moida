'use client';

import { type ComponentProps, useState } from 'react';
import { useTeam } from '../../_account/team';
import { useDirectSessions } from '../../_hub/live';
import type { ChatSummary, ProjectList } from '../../_task/types';
import { Icon } from '../../_ui/Icon';
import { HOME_HREF } from '../menu';
import { type DirectOpen, DirectSessionItem } from './DirectSessionItem';
import { directShown, withDirect } from './direct-rail';
import { WorkList } from './WorkList';
import { WorkRow } from './WorkRow';
import {
  computerName,
  type RailBy,
  railFind,
  railGroups,
  railShown,
  type WorkPlace,
} from './work-rail';

// 작업 화면의 왼쪽 목록 (C2 2026-12-18, O1 2026-12-22): 이름 줄 · 찾기 아래에 작업들. 기본은 앱과 같은 묶음(WorkList, 2026-12-30)이고
// 컴퓨터 › 프로젝트 · 상태 · 사람으로 바꿔 묶을 수도 있다. 끝난 세션은 묶음마다 몇 개만 펴 두고 나머지는 "더 보기".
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
  directs,
  onNew,
  onAddProject,
  onFold,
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
  directs: DirectOpen;
  onNew: ComponentProps<typeof WorkList>['onNew'];
  onAddProject: (() => void) | null;
  /** 왼쪽 목록 접기 */
  onFold: () => void;
  /** 컴퓨터로 묶을 때 맨 위의 허브 (?pc=) */
  first?: string | null;
}) {
  const [find, setFind] = useState('');
  /** 끝난 세션까지 편 묶음 */
  const [more, setMore] = useState<readonly string[]>([]);
  const team = useTeam();
  const seen = directShown(useDirectSessions().data?.sessions ?? [], find);
  const direct = by === 'pc' ? seen : [];
  const found = railFind(chats ?? [], find);
  const groups =
    by === 'work'
      ? []
      : withDirect(railGroups(found, by, hubs, projects, first, team.people), direct, first);
  const hubOwner = (id: string) => {
    const hub = hubs.find((h) => h.id === id);
    return hub ? team.ownerOf(hub.ownerId) : null;
  };
  const confirming = (id: string) =>
    (hubs.find((h) => h.id === id)?.now?.waiting as { for?: unknown } | null)?.for === 'confirm';
  return (
    <nav className="work-rail" aria-label="작업 목록">
      <div className="work-brand">
        <a href={HOME_HREF}>Moida</a>
        <select
          className="work-by"
          aria-label="묶는 기준"
          value={by}
          onChange={(e) => onBy(e.target.value as RailBy)}
        >
          <option value="work">작업별</option>
          <option value="pc">컴퓨터별</option>
          <option value="state">상태별</option>
          {team.many && <option value="who">사람별</option>}
        </select>
        <button
          type="button"
          className="icon-button"
          aria-label="왼쪽 목록 접기"
          title="왼쪽 목록 접기"
          onClick={onFold}
        >
          <Icon name="panel" />
        </button>
      </div>
      <div className="work-find">
        <Icon name="search" />
        <input
          type="search"
          aria-label="작업 찾기"
          placeholder="작업 찾기"
          value={find}
          onChange={(e) => setFind(e.target.value)}
        />
      </div>
      {chats === null && <p className="label-mono loading">불러오는 중…</p>}
      {chats && by === 'work' && (
        <WorkList
          chats={found}
          direct={seen}
          hubs={hubs}
          projects={projects}
          finding={find.trim() !== ''}
          at={at}
          open={open}
          onPick={onPick}
          directs={directs}
          onNew={onNew}
          onAddProject={onAddProject}
        />
      )}
      {chats && by !== 'work' && groups.length === 0 && (
        <p className="rows-empty">
          {chats.length > 0 ? '찾는 작업이 없어요' : '아직 작업이 없어요'}
        </p>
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
                  <DirectSessionItem session={s} as="row" directs={directs} />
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
                        as={c.workDir || c.projectId ? 'code' : c.targetHubId ? 'desk' : 'talk'}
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
                    지난 일 {hidden}개 더 보기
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
