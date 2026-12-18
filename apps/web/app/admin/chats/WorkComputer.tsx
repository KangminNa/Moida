'use client';

import Link from 'next/link';
import { type ReactNode, useState } from 'react';
import { hubLine } from '../../_hub/labels';
import type { Hub } from '../../_hub/types';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { CHAT_STATE } from '../../_task/labels';
import type { ChatSummary } from '../../_task/types';
import { HubNow } from '../hubs/HubNow';
import { HubProcs } from '../hubs/HubProcs';
import { HubScripts } from '../hubs/HubScripts';
import { BROWSER_HREF, HUBS_HREF } from '../menu';

/** 허브 칸의 탭 (다시 그리기 2026-12-18): 지금 하는 일 · 맡긴 스크립트 기록 · 오래 도는 명령 */
const TABS = { now: '지금', log: '기록', shell: '셸' } as const;

// 작업 화면의 오른쪽 컴퓨터 칸 (C2 2026-12-18): 보고 있는 세션이 일하는 컴퓨터. ⌘J로 접고 편다.
// 허브면 탭 셋: 지금(켜짐 · 지금 하는 단계 HubNow · 확인 기다림 · 멈추기) · 기록(맡긴 스크립트) · 셸(오래 도는 명령).
// 서버면 세션 상태와 서버 브라우저로 가는 길.
// 화면 사진은 그 컴퓨터의 앱에서만 본다 (Moda의 hub_look 그림은 서버 메모리에 10분만 남고 웹에 내보내지 않는다)
export function WorkComputer({
  chat,
  hubs,
  reload,
  fallback = null,
}: {
  chat: ChatSummary | null;
  hubs: readonly Hub[];
  reload: () => unknown;
  /** 세션을 고르기 전에 보일 허브 (허브 앱에서 연 콘솔의 ?pc=, 허브.md 5f) */
  fallback?: string | null;
}) {
  const action = useAction();
  const [tab, setTab] = useState<keyof typeof TABS>('now');
  const hubId = chat ? chat.targetHubId : fallback;
  if (!chat && !hubs.some((h) => h.id === fallback))
    return (
      <aside className="work-pc" aria-label="컴퓨터">
        <p className="rows-empty">세션을 고르면 그 컴퓨터가 보여요</p>
      </aside>
    );
  const hub = hubId ? (hubs.find((h) => h.id === hubId) ?? null) : null;

  if (chat && !chat.targetHubId)
    return (
      <aside className="work-pc" aria-label="컴퓨터">
        <h2>
          <span className={chat.state === 'working' ? 'hub-dot work' : 'hub-dot on'} aria-hidden />
          이 서버
        </h2>
        <p className="note">{CHAT_STATE[chat.state] ?? chat.state} · 서버 러너가 맡아요</p>
        <Link className="ghost small" href={BROWSER_HREF}>
          서버 브라우저 보기
        </Link>
        <p className="note">/pc 이름으로 다른 컴퓨터에 맡겨요</p>
      </aside>
    );

  if (!hub)
    return (
      <aside className="work-pc" aria-label="컴퓨터">
        <p className="error">없는 컴퓨터예요. /pc로 다시 골라요</p>
      </aside>
    );

  const stop = () => {
    const now = hub.now;
    if (!now || !window.confirm(`"${now.goal}"를 멈출까요? 하던 단계에서 멈추고 이어지지 않아요`))
      return;
    void action.run('stop', () => api('POST', `/api/hub-scripts/${now.scriptId}/stop`), {
      done: '하던 일을 멈췄어요',
      reload,
    });
  };

  const panes: Record<keyof typeof TABS, ReactNode> = {
    now: (
      <>
        <p className="note">{hubLine(hub)}</p>
        {hub.online ? <HubNow hub={hub} /> : <p className="note rows-empty">꺼져 있어요</p>}
        {hub.now && (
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
    log: <HubScripts hubId={hub.id} action={action} />,
    shell:
      hub.procs.length > 0 ? (
        <HubProcs hub={hub} action={action} reload={reload} />
      ) : (
        <p className="note rows-empty">도는 명령 없음</p>
      ),
  };

  return (
    <aside className="work-pc" aria-label="컴퓨터">
      <h2>
        <span
          className={hub.online && hub.now ? 'hub-dot work' : hub.online ? 'hub-dot on' : 'hub-dot'}
          aria-hidden
        />
        <Link href={`${HUBS_HREF}?hub=${hub.id}`}>{hub.name}</Link>
      </h2>
      <div className="work-pc-tabs" role="tablist" aria-label="컴퓨터 칸">
        {(Object.keys(TABS) as (keyof typeof TABS)[]).map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            aria-selected={tab === k}
            className={tab === k ? 'on' : undefined}
            onClick={() => setTab(k)}
          >
            {TABS[k]}
            {k === 'shell' && hub.procs.length > 0 && <small> {hub.procs.length}</small>}
          </button>
        ))}
      </div>
      {panes[tab]}
      {action.problem && <p className="error">{action.problem}</p>}
    </aside>
  );
}
