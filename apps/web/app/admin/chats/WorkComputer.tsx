'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { useTeam } from '../../_account/team';
import { hubLine } from '../../_hub/labels';
import type { Hub, HubOther } from '../../_hub/types';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { CHAT_STATE } from '../../_task/labels';
import type { ChatSummary } from '../../_task/types';
import { HubGrants } from '../hubs/HubGrants';
import { HubNow } from '../hubs/HubNow';
import { HubProcs } from '../hubs/HubProcs';
import { HubScripts } from '../hubs/HubScripts';
import { HubSessions } from '../hubs/HubSessions';
import { HubShares } from '../hubs/HubShares';
import { BROWSER_HREF, HUBS_HREF } from '../menu';
import { folderName } from './work-rail';
import type { SideTab } from './work-side';

type Tab = Exclude<SideTab, 'files' | 'branch'>;

// 오른쪽 칸의 컴퓨터 (C2 2026-12-18, 2026-12-30부터 탭은 WorkSide): 보고 있는 작업이나 새 작업이 일할 컴퓨터.
// 화면: 켜짐 · 지금 하는 단계(HubNow) · 확인 기다림 · 멈추기. 한 동작: 맡긴 스크립트와 오래 도는 명령. 컴퓨터: 권한 · 빌려주기 · 세션 모으기.
// 서버면 작업 상태와 서버 브라우저로 가는 길.
// 화면 사진은 그 컴퓨터의 앱에서만 본다 (Moda의 hub_look 그림은 서버 메모리에 10분만 남고 웹에 내보내지 않는다)
export function WorkComputer({
  tab,
  chat,
  hubId,
  hubs,
  others,
  reload,
}: {
  tab: Tab;
  chat: ChatSummary | null;
  /** 그 컴퓨터. 서버면 null */
  hubId: string | null;
  hubs: readonly Hub[];
  /** 허락받지 않은 남의 컴퓨터 (이름과 주인만) */
  others: readonly HubOther[];
  reload: () => unknown;
}) {
  const team = useTeam();
  const action = useAction();
  const hub = hubId ? (hubs.find((h) => h.id === hubId) ?? null) : null;

  if (hubId === null)
    return (
      <section className="work-pc-box" aria-label="컴퓨터">
        <h2>
          <span className={chat?.state === 'working' ? 'hub-dot work' : 'hub-dot on'} aria-hidden />
          이 서버
        </h2>
        <p className="note">
          {chat ? `${CHAT_STATE[chat.state] ?? chat.state} · ` : ''}서버 러너가 맡아요
        </p>
        {team.admin && (
          <>
            <Link className="ghost small" href={BROWSER_HREF}>
              서버 브라우저 보기
            </Link>
            <p className="note">/pc 이름으로 다른 컴퓨터에 맡겨요</p>
          </>
        )}
      </section>
    );

  const other = hub ? null : others.find((h) => h.id === hubId);
  if (other)
    return (
      <section className="work-pc-box" aria-label="컴퓨터">
        <h2>
          {other.name}
          <span className="work-chip">{team.ownerOf(other.ownerId)}</span>
        </h2>
        <p className="note">허락받지 않은 컴퓨터라 이름만 보여요</p>
        <Link className="ghost small fit" href={`${HUBS_HREF}?hub=${other.id}`}>
          요청하기
        </Link>
      </section>
    );
  if (!hub)
    return (
      <section className="work-pc-box" aria-label="컴퓨터">
        <p className="error">없는 컴퓨터예요. /pc로 다시 골라요</p>
      </section>
    );

  const mine = team.mine(hub.ownerId);
  const stop = () => {
    const now = hub.now;
    if (!now || !window.confirm(`"${now.goal}"를 멈출까요? 하던 단계에서 멈추고 이어지지 않아요`))
      return;
    void action.run('stop', () => api('POST', `/api/hub-scripts/${now.scriptId}/stop`), {
      done: '하던 일을 멈췄어요',
      reload,
    });
  };

  const panes: Record<Tab, ReactNode> = {
    screen: (
      <>
        <p className="note">{hubLine(hub)}</p>
        {chat?.workDir && (
          <p className="note" title={chat.workDir}>
            작업 폴더 · {folderName(chat.workDir)}
          </p>
        )}
        {hub.online ? <HubNow hub={hub} /> : <p className="note rows-empty">꺼져 있어요</p>}
        {mine && hub.now && (
          <button
            type="button"
            className="ghost small"
            disabled={action.busy !== null}
            onClick={stop}
          >
            {action.busy ? '멈추는 중' : '하던 일 멈추기'}
          </button>
        )}
      </>
    ),
    acts: (
      <>
        {hub.procs.length > 0 && <HubProcs hub={hub} action={action} reload={reload} />}
        <HubScripts hubId={hub.id} action={action} readOnly={!mine} />
      </>
    ),
    pc: mine ? (
      <>
        <HubGrants hub={hub} action={action} reload={reload} />
        <HubShares hub={hub} action={action} reload={reload} />
        <HubSessions hubId={hub.id} action={action} />
      </>
    ) : (
      <p className="note rows-empty">권한은 컴퓨터 주인만 바꿔요</p>
    ),
  };

  return (
    <section className="work-pc-box" aria-label="컴퓨터">
      <h2>
        <span
          className={
            hub.online && hub.busy ? 'hub-dot work' : hub.online ? 'hub-dot on' : 'hub-dot'
          }
          aria-hidden
        />
        <Link href={`${HUBS_HREF}?hub=${hub.id}`}>{hub.name}</Link>
        {!mine && <span className="work-chip">{team.ownerOf(hub.ownerId)}</span>}
      </h2>
      {panes[tab]}
      {action.problem && <p className="error">{action.problem}</p>}
    </section>
  );
}
