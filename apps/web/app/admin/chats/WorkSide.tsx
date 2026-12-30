'use client';

import { type ReactNode, useEffect } from 'react';
import type { Hub, HubOther } from '../../_hub/types';
import type { ChatSummary } from '../../_task/types';
import { Icon } from '../../_ui/Icon';
import { DirectBack } from './DirectInfo';
import { WorkComputer } from './WorkComputer';
import { WorkAsk, WorkInfo } from './WorkInfo';
import { SIDES, type SideTab } from './work-side';

// 작업 화면의 오른쪽 칸 (2026-12-30, 앱의 오른쪽 칸과 같은 아이콘 탭): 파일 · 브랜치 · 한 동작 · 화면, 그리고 웹에만 있는 컴퓨터(권한 · 세션 모으기).
// 파일 · 브랜치의 목록은 가운데의 코드 화면이 이 자리(slot)에 그린다: 무엇을 골랐는지를 둘이 따로 들지 않게.
// 기다리는 물음은 어느 탭에서나 맨 위에. 작업을 고르기 전에는 일할 컴퓨터
export function WorkSide({
  chat,
  direct,
  code,
  tab,
  wide,
  onTab,
  slot,
  hubs,
  others,
  reload,
  target,
  onTarget,
  onAnswer,
  onPart,
  onFold,
}: {
  chat: ChatSummary | null;
  /** 직접 연 세션을 보는 동안 그 세션의 카드 */
  direct: ReactNode;
  /** 코드를 볼 수 있는 작업인가 (내 컴퓨터의 폴더에서 한다) */
  code: boolean;
  tab: SideTab;
  /** 넓은 화면인가. 좁으면 파일 목록은 파일 옆에 있어 그 탭을 빼 둔다 */
  wide: boolean;
  onTab: (tab: SideTab) => void;
  /** 파일 · 브랜치 목록이 들어올 자리 */
  slot: (el: HTMLElement | null) => void;
  hubs: readonly Hub[];
  others: readonly HubOther[];
  reload: () => unknown;
  /** 새 작업의 컴퓨터 ("server"나 허브 id) */
  target: string | null;
  onTarget: (target: string) => void;
  onAnswer: () => void;
  onPart: (copy: string) => void;
  onFold: () => void;
}) {
  // ⌘(Ctrl) 1~5로 탭을 바꾼다
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return;
      const picked = SIDES[Number(e.key) - 1];
      if (!picked) return;
      e.preventDefault();
      onTab(picked.key);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onTab]);
  const shown = SIDES.filter((s) => wide || s.key !== 'files');
  const listed = tab === 'files' || tab === 'branch';
  const hubId = chat ? chat.targetHubId : target === 'server' ? null : target;
  const computer = hubs.find((h) => h.id === hubId)?.name ?? null;
  return (
    <aside className="work-pc" aria-label="작업 정보">
      <div className="work-side-tabs">
        <div role="tablist" aria-label="오른쪽 칸">
          {shown.map((s) => (
            <button
              key={s.key}
              type="button"
              role="tab"
              className="icon-button"
              aria-selected={tab === s.key}
              aria-label={s.name}
              title={`${s.name} · ⌘${SIDES.indexOf(s) + 1}`}
              onClick={() => onTab(s.key)}
            >
              <Icon name={s.icon} />
            </button>
          ))}
        </div>
        <button
          type="button"
          className="icon-button work-fold-right"
          aria-label="오른쪽 칸 접기"
          title="오른쪽 칸 접기 · ⌘J"
          onClick={onFold}
        >
          <Icon name="panel-right" />
        </button>
      </div>
      {chat && <WorkAsk chat={chat} onAnswer={onAnswer} />}
      {tab === 'branch' && direct}
      {tab === 'branch' && chat?.fromSession && code && (
        <DirectBack chatId={chat.id} computer={computer} />
      )}
      {!chat && !direct && listed ? (
        <Computers hubs={hubs} target={target} onTarget={onTarget} />
      ) : listed ? (
        <>
          {code && !wide ? null : code ? (
            <div className="work-slot" ref={slot} />
          ) : direct ? null : (
            <p className="rows-empty">
              {chat?.workDir
                ? '다른 사람의 작업이라 코드는 볼 수 없어요'
                : '폴더 없이 하는 작업이라 볼 코드가 없어요'}
            </p>
          )}
          {chat && tab === 'branch' && <WorkInfo chat={chat} onPart={onPart} />}
        </>
      ) : (
        <>
          <WorkComputer
            key={hubId ?? 'server'}
            tab={tab}
            chat={chat}
            hubId={hubId}
            hubs={hubs}
            others={others}
            reload={reload}
          />
          {chat && !code && tab === 'screen' && <WorkInfo chat={chat} onPart={onPart} />}
        </>
      )}
    </aside>
  );
}

/** 일할 컴퓨터: 누르면 새 작업을 그 컴퓨터에서 */
function Computers({
  hubs,
  target,
  onTarget,
}: {
  hubs: readonly Hub[];
  target: string | null;
  onTarget: (target: string) => void;
}) {
  return (
    <section className="work-info">
      <h3>
        일할 컴퓨터 <small>{hubs.length}</small>
      </h3>
      {hubs.length === 0 && <p className="note">Moida 앱을 설치한 컴퓨터가 여기에 보여요</p>}
      {hubs.map((h) => (
        <button
          key={h.id}
          type="button"
          className="work-computer"
          aria-pressed={h.id === target}
          onClick={() => onTarget(h.id)}
        >
          <b className="clamp-1">{h.name}</b>
          <small>{!h.online ? '꺼짐' : h.busy ? '일하는 중' : '켜짐'}</small>
        </button>
      ))}
    </section>
  );
}
