'use client';

import { useState } from 'react';
import { useTeam } from '../../_account/team';
import type { Hub } from '../../_hub/types';
import { ago } from '../../_lib/time-ago';
import type { ChatSummary, ProjectList } from '../../_task/types';
import { WorkDot, WorkKids } from './WorkRow';
import { computerName, projectOf, railShown, WORK_COLUMNS, workState } from './work-rail';

/** 끝남 칸에 펴 두는 수 */
const ENDED = 12;

// 진행판 (O1 2026-12-22): 모든 세션을 답을 기다림 · 일하는 중 · 검토할 것 · 끝남 네 칸으로. 누르면 그 세션이 열린다.
// 칸은 상태에서 나오므로 끌어서 옮기지 않는다
export function WorkBoard({
  chats,
  hubs,
  projects,
  onPick,
}: {
  chats: readonly ChatSummary[] | null;
  hubs: readonly Hub[];
  projects: ProjectList['items'];
  onPick: (id: string) => void;
}) {
  const { ownerOf } = useTeam();
  const [all, setAll] = useState(false);
  if (!chats) return <p className="label-mono loading">불러오는 중…</p>;
  return (
    <div className="work-board">
      <h1 className="sr">진행판</h1>
      {WORK_COLUMNS.map((col) => {
        const rows = chats.filter((c) => col.states.includes(workState(c)));
        const shown = all ? rows : railShown(rows, null, ENDED);
        return (
          <section key={col.key} aria-label={col.name}>
            <h2>
              {col.name} <small>{rows.length}</small>
            </h2>
            {rows.length === 0 && <p className="note">없음</p>}
            {shown.map((c) => {
              const state = workState(c);
              const project = projectOf(c, projects).name;
              const at = c.last?.at ?? c.updatedAt;
              return (
                <button key={c.id} type="button" className="work-card" onClick={() => onPick(c.id)}>
                  <span className="work-row-top">
                    <WorkDot state={state} />
                    <b>{c.title}</b>
                  </span>
                  {state === 'ask' && c.ask && <small className="work-ask">{c.ask}</small>}
                  {state === 'run' && <WorkKids kids={c.kids} />}
                  <span className="work-card-foot">
                    <span className="clamp-1">
                      {ownerOf(c.ownerId) ? `${ownerOf(c.ownerId)} · ` : ''}
                      {computerName(c.targetHubId, hubs)}
                      {project ? ` · ${project}` : ''}
                    </span>
                    <time dateTime={at}>{ago(at)}</time>
                  </span>
                </button>
              );
            })}
            {rows.length > shown.length && (
              <button type="button" className="work-more" onClick={() => setAll(true)}>
                {rows.length - shown.length}개 더 보기
              </button>
            )}
          </section>
        );
      })}
    </div>
  );
}
