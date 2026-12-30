'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTeam } from '../../_account/team';
import { useHubs } from '../../_hub/live';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { useChats, usePendingApprovals, useProjects } from '../../_task/live';
import type { Chat } from '../../_task/types';
import { ChatThreadPanel } from './ChatThreadPanel';
import { startTarget } from './start-target';
import { useWorkKeys, WORK_VIEW_EVENT } from './use-work-keys';
import { useWorkLook, useWorkSide } from './use-work-look';
import { WorkAddProject } from './WorkAddProject';
import { WorkBoard } from './WorkBoard';
import { WorkFresh } from './WorkFresh';
import { WorkPalette } from './WorkPalette';
import { WorkRail } from './WorkRail';
import { hasCode, WorkSession } from './WorkSession';
import { WorkSide } from './WorkSide';
import { WorkStatus, WorkSwitch, type WorkView } from './WorkStatus';
import { WorkTabStrip } from './WorkTabStrip';
import { useWorkCommands } from './work-commands';
import { orderOf, type WorkSeat } from './work-list';
import { type RailBy, workState } from './work-rail';
import { listOf, type SideTab } from './work-side';
import { WORK_SLASH } from './work-slash';
import {
  besideOf,
  closeTab,
  openTab,
  stepIn,
  type WorkPane,
  type WorkTabs,
  writeTabs,
} from './work-tabs';
import '../hubs/hubs.css';
import './console-home.css';
import './work.css';

/** 목록의 + 를 누르지 않은 새 작업 */
const NO_SEAT: WorkSeat = { target: null, dir: null, projectId: null };

const typeHere = () =>
  setTimeout(() => document.querySelector<HTMLTextAreaElement>('.work-main textarea')?.focus(), 0);

// 작업 화면 (C2 2026-12-18, O1 2026-12-22, 2026-12-30부터 앱과 같은 배치. 콘솔 첫 화면 /admin): 왼쪽 목록(데스크톱 작업 · 프로젝트 · 대화) ·
// 가운데 열린 작업(탭, 둘을 나란히)이나 진행판 · 오른쪽 칸(파일 · 브랜치 · 한 동작 · 화면 · 컴퓨터) · 아래 상태 줄.
// 입력은 늘 아래: Enter는 지금 세션에, ⌘Enter는 같은 컴퓨터의 새 세션. 키는 use-work-keys, 빗금 명령은 work-commands.
// 탭 · 나눔은 주소에 둔다 (work-tabs). 폰은 한 칸씩 (아래 칸 바꾸기)
export function WorkPanel({
  initial,
  pc = null,
  add = false,
}: {
  initial: WorkTabs;
  pc?: string | null;
  /** 프로젝트 추가 창을 연 채로 (?add=project) */
  add?: boolean;
}) {
  const chats = useChats();
  const hubs = useHubs();
  const projectList = useProjects();
  const projects = projectList.data?.items ?? [];
  const approvals = usePendingApprovals();
  const [tabs, setTabs] = useState(initial);
  const [palette, setPalette] = useState(false);
  const [view, setView] = useState<WorkView>(initial.at || initial.board ? 'main' : 'rail');
  // 허브 앱에서 연 콘솔(?pc=, 허브.md 5f)은 그 컴퓨터를 맨 위에, 새 세션도 그 컴퓨터로
  const [by, setBy] = useState<RailBy>(pc ? 'pc' : 'work');
  const look = useWorkLook();
  const [adding, setAdding] = useState(add);
  /** 새 세션의 컴퓨터 ("server"나 허브 id) */
  const [newTarget, setNewTarget] = useState(pc ?? 'server');
  const [seat, setSeat] = useState({ ...NO_SEAT, n: 0 });
  const starting = useAction();
  const { hubs: hubList = [], others = [] } = hubs.data ?? {};
  /** 세션 옆에 이름을 적을 컴퓨터 (허락받지 않은 것도 이름은 안다) */
  const places = [...hubList, ...others];
  const list = chats.data?.chats ?? null;
  const team = useTeam();
  const mine = hubList.filter((h) => team.mine(h.ownerId));
  const order = orderOf(list ?? [], by, places, projects, pc, team.people).map((c) => c.id);
  const current = list?.find((c) => c.id === tabs.at) ?? null;
  const beside = besideOf(tabs);
  const code = hasCode(current, team.mine);
  const side = useWorkSide(tabs, current !== null, code);

  // 주소를 바꿔치기한다 (기록을 쌓지 않는다: 뒤로 가기가 탭마다 걸리지 않게)
  useEffect(() => {
    const url = new URL(window.location.href);
    const params = writeTabs(url.searchParams, tabs);
    if (adding) params.set('add', 'project');
    else params.delete('add');
    url.search = params.toString();
    // null을 주면 Next가 주소 값(useSearchParams)도 맞춘다: 독이 진행판을 켠 것으로 그린다
    window.history.replaceState(null, '', url);
  }, [tabs, adding]);

  const pick = useCallback((id: string) => {
    setTabs((t) => openTab(t, id));
    setView('main');
    setPalette(false);
  }, []);

  /** 진행판 열고 닫기 (Alt B, 독의 진행판) */
  const board = useCallback((on?: boolean) => {
    setTabs((t) => ({ ...t, board: on ?? !t.board }));
    setView('main');
  }, []);
  useEffect(() => {
    const shown = (e: Event) => board((e as CustomEvent<string>).detail === 'board');
    window.addEventListener(WORK_VIEW_EVENT, shown);
    return () => window.removeEventListener(WORK_VIEW_EVENT, shown);
  }, [board]);

  /** 새 세션: 글이 있으면 바로 만들고, 없으면 새 세션 칸을 열어 입력으로 */
  const fresh = useCallback(
    (text: string, wanted: string, from: WorkSeat = NO_SEAT) => {
      const target = startTarget(wanted, mine, team.admin);
      setNewTarget(wanted);
      setPalette(false);
      setView('main');
      if (!text || !target) {
        setSeat((s) => ({ ...from, n: s.n + 1 }));
        setTabs((t) => ({ ...t, at: null, split: false, board: false }));
        typeHere();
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

  /** 화면을 쓸 컴퓨터: 지금 것 → 켜진 내 컴퓨터 → 내 첫 컴퓨터 */
  const desk = () =>
    [current?.targetHubId, newTarget].find((id) => mine.some((h) => h.id === id)) ??
    (mine.find((h) => h.online) ?? mine[0])?.id ??
    'server';
  const newWork = (kind: 'desk' | 'code' | 'talk', from: WorkSeat = NO_SEAT) =>
    fresh('', from.target ?? (kind === 'talk' ? 'server' : desk()), from);

  const show = (
    id: string,
    pane: WorkPane,
    file: string | null = null,
    part: string | null = null,
  ) => setTabs((t) => ({ ...openTab(t, id), pane, part, file }));
  /** 오른쪽 칸의 탭. 가운데에서 코드를 보고 있으면 파일 · 브랜치는 가운데도 함께 바꾼다 */
  const pickSide = (tab: SideTab) => {
    const list = listOf(tab);
    if (current && code && tabs.pane !== 'chat' && list) show(current.id, list);
    else side.pick(tab);
  };

  useWorkKeys({
    palette: () => setPalette((p) => !p),
    fresh: () => fresh('', current?.targetHubId ?? 'server'),
    step: (by) => {
      const next = stepIn(order, tabs.at, by);
      if (next) pick(next);
    },
    board: () => board(),
    split: () => setTabs((t) => ({ ...t, split: !t.split })),
    fold: () => look.fold('right'),
  });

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
      else typeHere();
    }, 0);
  }

  const waiting = approvals.data?.approvals.length ?? 0;

  return (
    <div
      className="work-screen"
      data-view={view}
      data-left={look.left ? 'open' : 'closed'}
      data-side={look.right && !tabs.board ? 'open' : 'closed'}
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
        onNew={newWork}
        onAddProject={team.admin || mine.length > 0 ? () => setAdding(true) : null}
        onFold={() => look.fold('left')}
        first={pc}
      />
      <main className="work-main" data-slash>
        <WorkTabStrip
          tabs={tabs}
          chats={list}
          left={look.left}
          right={look.right}
          onPick={pick}
          onClose={(id) => setTabs((t) => closeTab(t, id))}
          onNew={() => fresh('', current?.targetHubId ?? newTarget)}
          onCloseView={() =>
            setTabs((t) => ({ ...t, board: false, at: t.at ?? t.open.at(-1) ?? null }))
          }
          onSplit={() => setTabs((t) => ({ ...t, split: !t.split }))}
          onPalette={() => setPalette(true)}
          onFold={look.fold}
        />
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
                  side={side.of(id)}
                  onShow={(pane, file, part) => show(id, pane, file, part)}
                >
                  <ChatThreadPanel
                    id={id}
                    onPick={pick}
                    onGone={() => setTabs((t) => closeTab(t, id))}
                    slash={WORK_SLASH}
                    onPart={(part) => show(id, 'changes', null, part)}
                    prepare={commands.prepareFor(
                      id,
                      list?.find((c) => c.id === id)?.targetHubId ?? 'server',
                    )}
                  />
                </WorkSession>
              ))
          ) : (
            <WorkFresh
              key={seat.n}
              hubs={mine}
              seat={seat}
              target={startTarget(newTarget, mine, team.admin)}
              onTarget={setNewTarget}
              onStarted={pick}
            />
          )}
        </div>
      </main>
      <WorkSide
        chat={current}
        code={code}
        tab={side.tab}
        wide={side.wide}
        onTab={pickSide}
        slot={side.setSlot}
        hubs={current ? hubList : mine}
        others={others}
        reload={hubs.reload}
        target={startTarget(newTarget, mine, team.admin)}
        onTarget={setNewTarget}
        onAnswer={answer}
        onPart={(part) => current && show(current.id, 'changes', null, part)}
        onFold={() => look.fold('right')}
      />
      <WorkStatus
        hubs={hubList}
        waiting={waiting}
        running={(list ?? []).filter((c) => workState(c) === 'run').length}
      />
      <WorkSwitch view={view} onView={setView} />
      {palette && (
        <WorkPalette
          chats={list ?? []}
          hubs={places}
          onSession={pick}
          onComputer={computer}
          onClose={() => setPalette(false)}
        />
      )}
      {adding && hubs.data && (
        <WorkAddProject
          hubs={mine}
          wanted={current?.targetHubId ?? newTarget}
          admin={team.admin}
          reload={projectList.reload}
          onClose={() => setAdding(false)}
          onDone={(to) => {
            setAdding(false);
            newWork('code', to);
          }}
        />
      )}
    </div>
  );
}
