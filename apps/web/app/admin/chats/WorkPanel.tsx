'use client';

import { useCallback, useEffect, useState } from 'react';
import { useHubs } from '../../_hub/live';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { useChats, usePendingApprovals } from '../../_task/live';
import type { Chat } from '../../_task/types';
import { ModaFace } from '../../_ui/ModaFace';
import type { ChatMessageBody } from './ChatForm';
import { ChatNewPanel } from './ChatNewPanel';
import { ChatThreadPanel } from './ChatThreadPanel';
import { WorkComputer } from './WorkComputer';
import { WorkPalette } from './WorkPalette';
import { computerName, WorkRail } from './WorkRail';
import { useWorkCommands } from './work-commands';
import { type RailBy, railOrder } from './work-rail';
import { pickComputer, readSlash, WORK_SLASH } from './work-slash';
import { besideOf, closeTab, openTab, stepIn, type WorkTabs, writeTabs } from './work-tabs';
import '../hubs/hubs.css';
import './console-home.css';
import './work.css';

/** 입력 칸 아래에 늘 보이는 키 (다시 그리기 2026-12-18) */
const KEYS: readonly (readonly [string, string])[] = [
  ['⌘K', '세션'],
  ['⌥N', '새 세션'],
  ['⌥↑↓', '오가기'],
  ['⌘\\', '나란히'],
  ['⌘J', '컴퓨터 칸'],
  ['⌘1~5', '컴퓨터 탭'],
  ['/', '명령'],
];

/** 폰에서 한 번에 보이는 칸 */
type View = 'rail' | 'main' | 'pc';

// 작업 화면 (C2 2026-12-18, 콘솔 첫 화면 /admin): 왼쪽 세션 줄 · 가운데 열린 세션(탭, 둘을 나란히) · 오른쪽 그 세션의 컴퓨터.
// 입력은 늘 아래: Enter는 지금 세션에, ⌘Enter는 같은 컴퓨터의 새 세션. ⌘K 고르기 · Alt N 새 세션 · Alt ↑↓ 세션 옮기기 · ⌘\ 나란히,
// 빗금 명령(/new · /pc · /model · /stop · /pause). 탭 · 나눔은 주소에 둔다 (work-tabs). 폰은 한 칸씩 (아래 칸 바꾸기)
export function WorkPanel({ initial, pc = null }: { initial: WorkTabs; pc?: string | null }) {
  const chats = useChats();
  const hubs = useHubs();
  const approvals = usePendingApprovals();
  const [tabs, setTabs] = useState(initial);
  const [palette, setPalette] = useState(false);
  const [view, setView] = useState<View>(initial.at ? 'main' : 'rail');
  /** 세션 줄을 묶는 기준 · 오른쪽 컴퓨터 칸을 펼쳤는가 (⌘J) */
  // 허브 앱에서 연 콘솔(?pc=, 허브.md 5f)은 그 컴퓨터부터: 컴퓨터로 묶고 맨 위에, 새 세션도 그 컴퓨터로
  const [by, setBy] = useState<RailBy>(pc ? 'pc' : 'state');
  const [side, setSide] = useState(true);
  /** 새 세션의 컴퓨터 ("server"나 허브 id) */
  const [newTarget, setNewTarget] = useState(pc ?? 'server');
  const starting = useAction();
  const hubList = hubs.data?.hubs ?? [];
  const list = chats.data?.chats ?? null;
  const order = railOrder(list ?? [], by, hubList, pc).map((c) => c.id);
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

  /** 새 세션: 글이 있으면 바로 만들고, 없으면 새 세션 칸을 열어 입력으로 */
  const fresh = useCallback(
    (text: string, target: string) => {
      setNewTarget(target);
      setPalette(false);
      setView('main');
      if (!text) {
        setTabs((t) => ({ ...t, at: null, split: false }));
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
    [starting, pick],
  );

  const commands = useWorkCommands({ hubs: hubList, onNew: fresh, reload: chats.reload });

  // 화면 전체의 키 (입력 칸 안에서도: 조합키만 쓴다)
  useEffect(() => {
    function keys(e: KeyboardEvent) {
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
  }, [fresh, pick, order, tabs.at, current?.targetHubId]);

  /** 새 세션 칸의 빗금 명령: /pc는 컴퓨터만 고르고, /new 글은 그 글로 시작 */
  async function prepareNew(body: ChatMessageBody): Promise<ChatMessageBody | null> {
    const slash = readSlash(body.message);
    if (slash?.cmd === 'pc') {
      const to = pickComputer(slash.name, hubList);
      if (to) setNewTarget(to);
      return null;
    }
    if (slash?.cmd === 'new') return slash.text ? { ...body, message: slash.text } : null;
    return body;
  }

  /** 컴퓨터 고르기(⌘K): 지금 세션이면 /pc와 같고, 없으면 새 세션의 컴퓨터 */
  function computer(target: string) {
    setPalette(false);
    if (!tabs.at) {
      setNewTarget(target);
      return;
    }
    const name = target === 'server' ? '서버' : (hubList.find((h) => h.id === target)?.name ?? '');
    void commands.prepareFor(tabs.at, target)({ message: `/pc ${name}` });
  }

  const titleOf = (id: string) => list?.find((c) => c.id === id)?.title ?? '…';
  const waiting = approvals.data?.approvals.length ?? 0;

  return (
    <div className="work-screen" data-view={view} data-side={side ? 'open' : 'closed'}>
      <WorkRail
        chats={list}
        hubs={hubList}
        at={tabs.at}
        open={tabs.open}
        by={by}
        onBy={setBy}
        onPick={pick}
        onNew={() => fresh('', current?.targetHubId ?? newTarget)}
        first={pc}
      />
      <main className="work-main" data-slash>
        <div className="work-tabs" role="tablist" aria-label="열린 세션">
          {tabs.open.map((id) => (
            <span key={id} className={id === tabs.at ? 'work-tab on' : 'work-tab'}>
              <button
                type="button"
                role="tab"
                aria-selected={id === tabs.at}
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
            {tabs.open.length > 1 && (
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
            {waiting > 0 && <span className="work-wait">승인 {waiting}</span>}
          </span>
        </div>
        {commands.problem && <p className="error">{commands.problem}</p>}
        {starting.problem && <p className="error">{starting.problem}</p>}
        <div className={beside ? 'work-panes two' : 'work-panes'}>
          {tabs.at ? (
            [tabs.at, beside]
              .filter((id): id is string => id !== null)
              .map((id) => (
                <div key={id} className="chat-pane">
                  <ChatThreadPanel
                    id={id}
                    onGone={() => setTabs((t) => closeTab(t, id))}
                    slash={WORK_SLASH}
                    prepare={commands.prepareFor(
                      id,
                      list?.find((c) => c.id === id)?.targetHubId ?? 'server',
                    )}
                  />
                </div>
              ))
          ) : (
            <div className="work-fresh">
              <div className="work-hello">
                <ModaFace size={56} />
                <h1>무엇을 할까요?</h1>
                <p>왼쪽에서 세션을 고르거나 아래에 적어 새로 시작해요</p>
              </div>
              <p className="note">
                새 세션 · <b>{computerName(newTarget === 'server' ? null : newTarget, hubList)}</b>
                에서
                {' · '}/pc 이름으로 바꿔요
              </p>
              <ChatNewPanel
                bare
                target={newTarget}
                slash={WORK_SLASH.filter((c) => c.cmd === 'new' || c.cmd === 'pc')}
                placeholder="무엇을 할까요? (Enter로 시작)"
                prepare={prepareNew}
                onStarted={pick}
              />
            </div>
          )}
        </div>
        <p className="work-keys">
          {KEYS.map(([k, what]) => (
            <span key={k}>
              <kbd>{k}</kbd> {what}
            </span>
          ))}
        </p>
      </main>
      <WorkComputer chat={current} hubs={hubList} reload={hubs.reload} fallback={pc} />
      <nav className="work-switch" aria-label="칸 바꾸기">
        {(['rail', 'main', 'pc'] as const).map((v) => (
          <button
            key={v}
            type="button"
            className={view === v ? 'on' : undefined}
            onClick={() => setView(v)}
          >
            {v === 'rail' ? '세션' : v === 'main' ? '대화' : '컴퓨터'}
          </button>
        ))}
      </nav>
      {palette && (
        <WorkPalette
          chats={list ?? []}
          hubs={hubList}
          onSession={pick}
          onComputer={computer}
          onClose={() => setPalette(false)}
        />
      )}
    </div>
  );
}
