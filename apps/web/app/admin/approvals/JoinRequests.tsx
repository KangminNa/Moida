'use client';

import Link from 'next/link';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { when } from '../../_task/labels';
import { useProjects } from '../../_task/live';
import { ROLE_LABELS } from '../../_workshop/labels';
import { useRequestedGrants, useRooms } from '../../_workshop/live';
import type { GrantLine } from '../../_workshop/types';
import { PROJECTS_HREF, ROOMS_HREF } from '../menu';

const CONFLICT = '이미 정한 참여예요. 최신 내용을 다시 읽었어요';

// 승인 메뉴의 참여 청함 (docs/작업장.md W-D11): 참여 링크로 들어와 참여를 청한 회원. 승인하면 그 권한으로 참여한다.
// 데이터는 workshop이 갖고, 결정도 workshop의 길(api/grants/:id/approve · reject)로 한다
export function JoinRequests() {
  const requested = useRequestedGrants();
  const rooms = useRooms();
  const projects = useProjects();
  const act = useAction();
  const roomName = new Map((rooms.data?.items ?? []).map((r) => [r.id, r.name]));
  const projectName = new Map((projects.data?.items ?? []).map((p) => [p.id, p.name]));

  function decide(g: GrantLine, approve: boolean) {
    void act.run(
      g.id,
      () =>
        api('POST', `/api/grants/${g.id}/${approve ? 'approve' : 'reject'}`, {
          version: g.version,
        }),
      { done: approve ? '참여 승인' : '참여 반려', reload: requested.reload, conflict: CONFLICT },
    );
  }

  if (requested.data === null)
    return requested.error ? (
      <p className="error">{requested.error}</p>
    ) : (
      <p className="label-mono loading">불러오는 중…</p>
    );
  if (requested.data.items.length === 0) return <p className="rows-empty">참여 청함 없음</p>;

  return (
    <div className="stack">
      {act.problem && <p className="error">{act.problem}</p>}
      <ul className="list" aria-label="참여 청함">
        {requested.data.items.map((g) => {
          const target = g.roomId
            ? {
                href: `${ROOMS_HREF}/${g.roomId}?tab=people`,
                name: roomName.get(g.roomId) ?? '작업',
              }
            : {
                href: `${PROJECTS_HREF}/${g.projectId}`,
                name: projectName.get(g.projectId ?? '') ?? '프로젝트',
              };
          return (
            <li key={g.id} className="list-cell app-row">
              <div className="item-main">
                <b>{g.email ?? '탈퇴한 회원'}</b>
                <small>
                  <Link href={target.href}>{target.name}</Link> · {ROLE_LABELS[g.role]} 권한 ·{' '}
                  {when(g.createdAt)}
                </small>
              </div>
              <div className="row">
                <button
                  type="button"
                  className="cta small"
                  disabled={act.busy !== null}
                  onClick={() => decide(g, true)}
                >
                  승인
                </button>
                <button
                  type="button"
                  className="ghost"
                  disabled={act.busy !== null}
                  onClick={() => decide(g, false)}
                >
                  반려
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
