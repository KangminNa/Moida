'use client';

import { useState } from 'react';
import { useTeam } from '../../_account/team';
import { useDirectSessions } from '../../_hub/live';
import { ago } from '../../_lib/time-ago';
import { useTodoCards } from '../../_task/live';
import type { ChatSummary, ProjectList } from '../../_task/types';
import { type DirectOpen, DirectSessionItem } from './DirectSessionItem';
import { directShown, directState, overlapText } from './direct-rail';
import { WorkDot, WorkKids } from './WorkRow';
import {
  computerName,
  projectOf,
  railShown,
  WORK_COLUMNS,
  type WorkPlace,
  workState,
} from './work-rail';

/** 끝남 칸에 펴 두는 수 */
const ENDED = 12;

// 진행판 (O1 2026-12-22): 모든 세션을 답을 기다림 · 일하는 중 · 검토할 것 · 끝남 네 칸으로. 누르면 그 세션이 열린다.
// 사람이 터미널에서 직접 연 세션(허브.md 5p-4)도 같은 칸에 둔다.
// 칸은 상태에서 나오므로 끌어서 옮기지 않는다
export function WorkBoard({
  chats,
  hubs,
  projects,
  onPick,
  directs,
}: {
  chats: readonly ChatSummary[] | null;
  hubs: readonly WorkPlace[];
  projects: ProjectList['items'];
  onPick: (id: string) => void;
  directs: DirectOpen;
}) {
  const { ownerOf } = useTeam();
  const [all, setAll] = useState(false);
  // 시작 전의 할 일 카드 (허브.md 8q장). 시작한 것은 그 세션이 아래 칸에 있다
  const todos = (useTodoCards().data?.cards ?? []).filter((c) => c.stage === 'ready');
  const seen = useDirectSessions().data;
  const direct = directShown(seen?.sessions ?? []);
  if (!chats) return <p className="label-mono loading">불러오는 중…</p>;
  return (
    <div className="work-board" data-todo={todos.length > 0 || undefined}>
      <h1 className="sr">진행판</h1>
      {todos.length > 0 && (
        <section aria-label="할 일">
          <h2>
            할 일 <small>{todos.length}</small>
          </h2>
          {todos.map((c) => (
            <button key={c.id} type="button" className="work-card" onClick={() => onPick(c.chatId)}>
              <b>{c.title}</b>
              <span className="work-card-foot">
                <span className="clamp-1">
                  {ownerOf(c.ownerId) ? `${ownerOf(c.ownerId)} · ` : ''}
                  {c.sources[0]?.who ?? computerName(c.hubId, hubs)}
                </span>
                <time dateTime={c.createdAt}>{ago(c.createdAt)}</time>
              </span>
            </button>
          ))}
        </section>
      )}
      {WORK_COLUMNS.map((col) => {
        const rows = chats.filter((c) => col.states.includes(workState(c)));
        const own = direct.filter((s) =>
          col.states.some((state) => state === directState(s.state)),
        );
        const shown = all ? rows : railShown(rows, null, ENDED);
        return (
          <section key={col.key} aria-label={col.name}>
            <h2>
              {col.name} <small>{rows.length + own.length}</small>
            </h2>
            {rows.length + own.length === 0 && <p className="note">없음</p>}
            {own.map((s) => (
              <DirectSessionItem
                key={`${s.hubId}/${s.tool}/${s.session}`}
                session={s}
                as="card"
                directs={directs}
              />
            ))}
            {shown.map((c) => {
              const state = workState(c);
              const project = projectOf(c, projects).name;
              const at = c.last?.at ?? c.updatedAt;
              const overlaps = seen?.chats.find((o) => o.chatId === c.id)?.overlaps ?? [];
              const same = overlapText(overlaps, ownerOf);
              return (
                <button key={c.id} type="button" className="work-card" onClick={() => onPick(c.id)}>
                  <span className="work-row-top">
                    <WorkDot state={state} />
                    <b>{c.title}</b>
                  </span>
                  {state === 'ask' && c.ask && <small className="work-ask">{c.ask}</small>}
                  {state === 'run' && <WorkKids kids={c.kids} />}
                  {same && <small className="work-ask">{same}</small>}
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
