'use client';

import { useTeam } from '../../_account/team';
import type { HubOther as Other } from '../../_hub/types';
import type { Action } from '../../_lib/use-action';
import { HubBorrow } from './HubBorrow';

/** 허락받지 않은 다른 사람의 컴퓨터 (2026-12-26, docs/팀.md 1장): 이름과 주인만 보이고 여기서 요청한다 */
export function HubOther({
  hub,
  action,
  reload,
}: {
  hub: Other;
  action: Action;
  reload: () => unknown;
}) {
  const owner = useTeam().ownerOf(hub.ownerId);
  return (
    <article className="panel hub-detail" aria-label={hub.name}>
      <header className="agent-top">
        <div className="item-main">
          <h2>{hub.name}</h2>
          <small>{owner}</small>
        </div>
      </header>
      <p className="note">허락받으면 켜짐 상태와 내가 시킨 일이 보이고 내 Moda가 쓸 수 있어요</p>
      <HubBorrow hub={{ ...hub, grants: [], shares: [] }} action={action} reload={reload} open />
    </article>
  );
}
