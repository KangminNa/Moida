'use client';

import Link from 'next/link';
import { type ReactNode, useEffect, useState } from 'react';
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

/** 허브 칸의 탭 (다시 그리기 2026-12-18, L1 2026-12-20): 지금 하는 일 · 맡긴 스크립트 기록 · 오래 도는 명령 · 세션 모으기 · 권한.
 *  ⌘(Ctrl) 1~5로 바꾼다 */
const TABS = { now: '지금', log: '기록', shell: '셸', sessions: '세션', grants: '권한' } as const;
type Tab = keyof typeof TABS;
const TAB_KEYS = Object.keys(TABS) as Tab[];
/** 남의 컴퓨터는 하는 일과 기록만 본다 (O5a) */
const OTHERS: readonly Tab[] = ['now', 'log'];

// 작업 화면의 오른쪽 칸 아래쪽, 컴퓨터 (C2 2026-12-18, 위쪽은 WorkInfo): 보고 있는 세션이 일하는 컴퓨터. ⌘J로 접고 편다.
// 허브면 탭 셋: 지금(켜짐 · 지금 하는 단계 HubNow · 확인 기다림 · 멈추기) · 기록(맡긴 스크립트) · 셸(오래 도는 명령).
// 서버면 세션 상태와 서버 브라우저로 가는 길.
// 화면 사진은 그 컴퓨터의 앱에서만 본다 (Moda의 hub_look 그림은 서버 메모리에 10분만 남고 웹에 내보내지 않는다)
export function WorkComputer({
  chat,
  hubs,
  others,
  reload,
  fallback = null,
}: {
  chat: ChatSummary | null;
  hubs: readonly Hub[];
  /** 허락받지 않은 남의 컴퓨터 (이름과 주인만) */
  others: readonly HubOther[];
  reload: () => unknown;
  /** 세션을 고르기 전에 보일 허브 (허브 앱에서 연 콘솔의 ?pc=, 허브.md 5f) */
  fallback?: string | null;
}) {
  const team = useTeam();
  const action = useAction();
  const [tab, setTab] = useState<Tab>('now');
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      const k = TAB_KEYS[Number(e.key) - 1];
      if (!k) return;
      e.preventDefault();
      setTab(k);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const hubId = chat ? chat.targetHubId : fallback;
  if (!chat && !hubs.some((h) => h.id === fallback))
    return (
      <section className="work-pc-box" aria-label="컴퓨터">
        <p className="rows-empty">세션을 고르면 그 컴퓨터가 보여요</p>
      </section>
    );
  const hub = hubId ? (hubs.find((h) => h.id === hubId) ?? null) : null;

  if (chat && !chat.targetHubId)
    return (
      <section className="work-pc-box" aria-label="컴퓨터">
        <h2>
          <span className={chat.state === 'working' ? 'hub-dot work' : 'hub-dot on'} aria-hidden />
          이 서버
        </h2>
        <p className="note">{CHAT_STATE[chat.state] ?? chat.state} · 서버 러너가 맡아요</p>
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
  const shown: readonly Tab[] = mine ? TAB_KEYS : OTHERS;
  const at = shown.includes(tab) ? tab : 'now';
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
    now: (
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
    log: <HubScripts hubId={hub.id} action={action} readOnly={!mine} />,
    shell:
      hub.procs.length > 0 ? (
        <HubProcs hub={hub} action={action} reload={reload} />
      ) : (
        <p className="note rows-empty">도는 명령 없음</p>
      ),
    sessions: <HubSessions hubId={hub.id} action={action} />,
    grants: (
      <>
        <HubGrants hub={hub} action={action} reload={reload} />
        <HubShares hub={hub} action={action} reload={reload} />
      </>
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
      <div className="work-pc-tabs" role="tablist" aria-label="컴퓨터 칸">
        {shown.map((k, i) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={at === k}
            className={at === k ? 'on' : undefined}
            title={`⌘${i + 1}`}
            onClick={() => setTab(k)}
          >
            {TABS[k]}
            {k === 'grants' && hub.asks.length > 0 && <small> {hub.asks.length}</small>}
            {k === 'shell' && hub.procs.length > 0 && <small> {hub.procs.length}</small>}
          </button>
        ))}
      </div>
      {panes[at]}
      {action.problem && <p className="error">{action.problem}</p>}
    </section>
  );
}
