'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTeam } from '../../_account/team';
import { useHubs } from '../../_hub/live';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { useChats, usePendingApprovals, useProjects } from '../../_task/live';
import type { Chat } from '../../_task/types';
import { Icon } from '../../_ui/Icon';
import { ChatThreadPanel } from './ChatThreadPanel';
import { startTarget } from './start-target';
import { WorkBoard } from './WorkBoard';
import { WorkComputer } from './WorkComputer';
import { WorkFresh } from './WorkFresh';
import { WorkInfo } from './WorkInfo';
import { WorkPalette } from './WorkPalette';
import { WorkRail } from './WorkRail';
import { WorkSession } from './WorkSession';
import { WorkStatus } from './WorkStatus';
import { useWorkCommands } from './work-commands';
import { type RailBy, railOrder } from './work-rail';
import { WORK_SLASH } from './work-slash';
import { besideOf, closeTab, openTab, stepIn, type WorkTabs, writeTabs } from './work-tabs';
import '../hubs/hubs.css';
import './console-home.css';
import './work.css';

/** 폰에서 한 번에 보이는 칸 */
type View = 'rail' | 'main' | 'pc';

// 작업 화면 (C2 2026-12-18, O1 2026-12-22, 콘솔 첫 화면 /admin): 왼쪽 세션 목록(컴퓨터 › 프로젝트 › 세션) · 가운데 열린 세션(탭, 둘을 나란히)이나
// 진행판 · 오른쪽 그 세션의 상태와 컴퓨터 · 아래 상태 줄(구독 사용량 · 켜진 컴퓨터).
// 입력은 늘 아래: Enter는 지금 세션에, ⌘Enter는 같은 컴퓨터의 새 세션. ⌘K 고르기 · Alt N 새 세션 · Alt ↑↓ 세션 옮기기 · ⌘\ 나란히 · Alt B 진행판,
// 빗금 명령(/new · /pc · /model · /stop · /pause). 탭 · 나눔은 주소에 둔다 (work-tabs). 폰은 한 칸씩 (아래 칸 바꾸기)
export function WorkPanel({ initial, pc = null }: { initial: WorkTabs; pc?: string | null }) {
  const chats = useChats();
  const hubs = useHubs();
  const projects = useProjects().data?.items ?? [];
  const approvals = usePendingApprovals();
  const [tabs, setTabs] = useState(initial);
  const [palette, setPalette] = useState(false);
  const [view, setView] = useState<View>(initial.at || initial.board ? 'main' : 'rail');
  // 허브 앱에서 연 콘솔(?pc=, 허브.md 5f)은 그 컴퓨터를 맨 위에, 새 세션도 그 컴퓨터로
  const [by, setBy] = useState<RailBy>('pc');
  const [side, setSide] = useState(true);
  /** 새 세션의 컴퓨터 ("server"나 허브 id) */
  const [newTarget, setNewTarget] = useState(pc ?? 'server');
  const starting = useAction();
  const { hubs: hubList = [], others = [] } = hubs.data ?? {};
  /** 세션 옆에 이름을 적을 컴퓨터 (허락받지 않은 것도 이름은 안다) */
  const places = [...hubList, ...others];
  const list = chats.data?.chats ?? null;
  const team = useTeam();
  const mine = hubList.filter((h) => team.mine(h.ownerId));
  const order = railOrder(list ?? [], by, places, projects, pc, team.people).map((c) => c.id);
  const current = list?.find((c) => c.id === tabs.at) ?? null;
  const beside = besideOf(tabs);

  // 주소를 바꿔치기한다 (기록을 쌓지 않는다: 뒤로 가기가 탭마다 걸리지 않게)
  useEffect(() => {
    const url = new URL(window.location.href);
    url.search = writeTabs(url.searchParams, tabs).toString();
    window.history.replaceState(window.history.state, '', url);
  }, [tabs]);

  const pick = useCallback((id: string) => {
    setTabs((t) => openTab(t, id));
    setView('main');
    setPalette(false);
  }, []);

  /** 진행판 열고 닫기 (Alt B) */
  const board = useCallback(() => {
    setTabs((t) => ({ ...t, board: !t.board }));
    setView('main');
  }, []);

  /** 새 세션: 글이 있으면 바로 만들고, 없으면 새 세션 칸을 열어 입력으로 */
  const fresh = useCallback(
    (text: string, wanted: string) => {
      const target = startTarget(wanted, mine, team.admin);
      setNewTarget(wanted);
      setPalette(false);
      setView('main');
      if (!text || !target) {
        setTabs((t) => ({ ...t, at: null, split: false, board: false }));
        setTimeout(
          () => document.querySelector<HTMLTextAreaElement>('.work-main textarea')?.focus(),
          0,
        );
        return;
      }
      void starting
        .run('new', () =>
          api<Chat>('POST', '/api/chats', {
            requestId: crypto.randomUUID(),
            message: text,
            target,
          }),
        )
        .then((reply) => reply?.ok && pick(reply.data.id));
    },
    [starting, pick, mine, team.admin],
  );

  const commands = useWorkCommands({ hubs: mine, onNew: fresh, reload: chats.reload });

  // 화면 전체의 키 (입력 칸 안에서도: 조합키만 쓴다)
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (e.defaultPrevented) return; // 코드 편집기가 쓴 키 (줄 옮기기 Alt ↑↓)
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPalette((p) => !p);
      } else if (e.altKey && e.code === 'KeyN') {
        e.preventDefault();
        fresh('', current?.targetHubId ?? 'server');
      } else if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        e.preventDefault();
        const next = stepIn(order, tabs.at, e.key === 'ArrowUp' ? -1 : 1);
        if (next) pick(next);
      } else if (e.altKey && e.code === 'KeyB') {
        e.preventDefault();
        board();
      } else if (mod && e.key === '\\') {
        e.preventDefault();
        setTabs((t) => ({ ...t, split: !t.split }));
      } else if (mod && e.key.toLowerCase() === 'j') {
        e.preventDefault();
        setSide((v) => !v);
      }
    }
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  }, [fresh, pick, board, order, tabs.at, current?.targetHubId]);

  /** 컴퓨터 고르기(⌘K): 지금 세션이면 /pc와 같고, 없으면 새 세션의 컴퓨터 */
  function computer(target: string) {
    setPalette(false);
    // 남의 세션은 바꾸지 않는다 (O5a). 진행판에서는 뒤에 열린 세션이 보이지 않는다: 그 세션을 바꾸지 않고 그 컴퓨터의 새 세션으로
    if (tabs.board || (current && !team.mine(current.ownerId))) {
      fresh('', target);
      return;
    }
    if (!tabs.at) {
      setNewTarget(target);
      return;
    }
    const name = target === 'server' ? '서버' : (hubList.find((h) => h.id === target)?.name ?? '');
    void commands.prepareFor(tabs.at, target)({ message: `/pc ${name}` });
  }

  /** 오른쪽 칸의 "답하기": 대화 안의 물음 카드로, 없으면 입력 칸으로 */
  function answer() {
    setView('main');
    setTimeout(() => {
      const card = document.querySelector('.work-main :is(.result-card, .offer-card)');
      if (card) card.scrollIntoView({ block: 'center', behavior: 'smooth' });
      else document.querySelector<HTMLTextAreaElement>('.work-main textarea')?.focus();
    }, 0);
  }

  const titleOf = (id: string) => list?.find((c) => c.id === id)?.title ?? '…';
  const waiting = approvals.data?.approvals.length ?? 0;

  return (
    <div
      className="work-screen"
      data-view={view}
      data-side={side && !tabs.board && tabs.pane === 'chat' ? 'open' : 'closed'}
    >
      <WorkRail
        chats={list}
        hubs={places}
        projects={projects}
        at={tabs.board ? null : tabs.at}
        open={tabs.open}
        by={by}
        onBy={setBy}
        onPick={pick}
        onNew={() => fresh('', current?.targetHubId ?? newTarget)}
        first={pc}
      />
      <main className="work-main" data-slash>
        <div className="work-tabs" role="tablist" aria-label="열린 세션">
          <span className={tabs.board ? 'work-tab on' : 'work-tab'}>
            <button
              type="button"
              role="tab"
              aria-selected={tabs.board}
              title="Alt B"
              onClick={board}
            >
              <Icon name="board" />
              진행판
            </button>
          </span>
          {tabs.open.map((id) => (
            <span key={id} className={!tabs.board && id === tabs.at ? 'work-tab on' : 'work-tab'}>
              <button
                type="button"
                role="tab"
                aria-selected={!tabs.board && id === tabs.at}
                className="clamp-1"
                onClick={() => pick(id)}
              >
                {titleOf(id)}
              </button>
              <button
                type="button"
                className="work-tab-x"
                aria-label="탭 닫기"
                onClick={() => setTabs((t) => closeTab(t, id))}
              >
                ×
              </button>
            </span>
          ))}
          <span className="work-tabs-end">
            {tabs.open.length > 1 && !tabs.board && (
              <button
                type="button"
                className={tabs.split ? 'ghost small on' : 'ghost small'}
                title="⌘\"
                onClick={() => setTabs((t) => ({ ...t, split: !t.split }))}
              >
                나란히
              </button>
            )}
            <button
              type="button"
              className="ghost small"
              title="⌘K"
              onClick={() => setPalette(true)}
            >
              고르기 ⌘K
            </button>
          </span>
        </div>
        {commands.problem && <p className="error">{commands.problem}</p>}
        {starting.problem && <p className="error">{starting.problem}</p>}
        <div className={beside ? 'work-panes two' : 'work-panes'}>
          {tabs.board ? (
            <WorkBoard chats={list} hubs={places} projects={projects} onPick={pick} />
          ) : tabs.at ? (
            [tabs.at, beside]
              .filter((id): id is string => id !== null)
              .map((id) => (
                <WorkSession
                  key={id}
                  chat={list?.find((c) => c.id === id) ?? null}
                  pane={id === tabs.at ? tabs.pane : 'chat'}
                  part={id === tabs.at ? tabs.part : null}
                  file={id === tabs.at ? tabs.file : null}
                  onShow={(pane, file = null, part = null) =>
                    setTabs((t) => ({ ...openTab(t, id), pane, part, file }))
                  }
                >
                  <ChatThreadPanel
                    id={id}
                    onPick={pick}
                    onGone={() => setTabs((t) => closeTab(t, id))}
                    slash={WORK_SLASH}
                    onPart={(part) =>
                      setTabs((t) => ({ ...openTab(t, id), pane: 'changes', part, file: null }))
                    }
                    prepare={commands.prepareFor(
                      id,
                      list?.find((c) => c.id === id)?.targetHubId ?? 'server',
                    )}
                  />
                </WorkSession>
              ))
          ) : (
            <WorkFresh
              hubs={mine}
              target={startTarget(newTarget, mine, team.admin)}
              onTarget={setNewTarget}
              onStarted={pick}
            />
          )}
        </div>
      </main>
      <aside className="work-pc" aria-label="세션 정보">
        {current && (
          <WorkInfo
            chat={current}
            onAnswer={answer}
            onPart={(part) =>
              setTabs((t) => ({ ...openTab(t, current.id), pane: 'changes', part, file: null }))
            }
          />
        )}
        <WorkComputer
          chat={current}
          hubs={hubList}
          others={others}
          reload={hubs.reload}
          fallback={pc}
        />
      </aside>
      <WorkStatus hubs={hubList} waiting={waiting} />
      <nav className="work-switch" aria-label="칸 바꾸기">
        {(['rail', 'main', 'pc'] as const).map((v) => (
          <button
            key={v}
            type="button"
            className={view === v ? 'on' : undefined}
            onClick={() => setView(v)}
          >
            {v === 'rail' ? '세션' : v === 'main' ? '작업' : '상태'}
          </button>
        ))}
      </nav>
      {palette && (
        <WorkPalette
          chats={list ?? []}
          hubs={places}
          onSession={pick}
          onComputer={computer}
          onClose={() => setPalette(false)}
        />
      )}
    </div>
  );
}
