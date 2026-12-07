'use client';

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { useLiveValue } from '../../_lib/use-live';
import { Screen } from '../../_plugins/installed/browser-tabs/Screen';
import { callFor } from '../../_plugins/packages';
import type { BrowserLive } from '../../_task/types';
import { Icon } from '../../_ui/Icon';
import { ChatBrowseOverlay } from './ChatBrowseOverlay';
import {
  cursorOf,
  jobOf,
  known,
  type LiveJob,
  minutesLeft,
  type Shown,
  shownOf,
  type TeamTask,
} from './chat-browser';

// 대화 옆 칸 브라우저 화면 (2026-11-30, 2026-12-01 매끄럽게): 크게 보는 대화에 브라우저 일을 맡기면 옆 칸이 바로 열린다
// (러너를 기다림 → 탭을 여는 중 → 일하는 화면). 그 일의 탭만 보인다 (서버가 알린 일 → 탭 id, chat-browser.ts).
// 화면은 패키지의 Screen(pin, 누르고 칠 수 있다)이라 승인 카드 · 같이 하기 카드가 오면 이 칸에서 바로 조작한다.
// 일이 끝나도 접지 않고 마지막 화면을 둔다 (접기 · 닫기는 사용자가). 같이 하기를 기다리는 동안은 "도와주세요".
// 탭의 주인은 하나다 (2026-12-03): 화면을 누르거나 [내가 하기]를 누르면 관리자가 쥐고(조작할 때마다 10분) AI는 기다린다,
// [돌려주기]를 누르면 AI가 화면을 다시 읽고 이어 간다. 같이 하기로 멈춘 탭은 카드의 [돌려주기]로.
// 서버의 바뀜은 흘려보내기(screen/live/stream)로 바로 받고, 열리지 않으면 SLOW_MS마다 묻는다.
// 폰 폭에서는 대화 위의 접히는 카드다 (globals.css .chat-pane.browse)
// 2026-12-05 "일하는 중" 층(ChatBrowseOverlay): 띠 · 테두리 · 누른 자리 · 단계 칩, [멈추기]는 작업 취소.
// 지금 보이는 일은 대화의 작업 줄(ChatTeamPanel)에도 한 줄로 보인다 (useBrowseShown)

const browserCall = callFor('browser-tabs');
const LIVE = '/api/p/browser-tabs/screen/live';
const OWNER = '/api/p/browser-tabs/screen/owner';
/** 흘려보내기가 열리지 않을 때 묻는 간격 */
const SLOW_MS = 15_000;
/** 끊긴 흘려보내기를 다시 여는 간격 (실패가 이어지면 늘린다) */
const RETRY_MS = [1_000, 3_000, 10_000, 30_000];
/** 남은 시간을 다시 그리는 간격 */
const CLOCK_MS = 15_000;

type View = { ids: ReadonlySet<string>; team: readonly TeamTask[] };
type Report = (chat: string, team: readonly TeamTask[]) => void;
const ChatTasks = createContext<Report | null>(null);
/** 옆 칸이 지금 보이는 일 (작업 줄의 "브라우저 · 입력하는 중 · 42초") */
const BrowseShown = createContext<{
  shown: Shown | null;
  tell: (shown: Shown | null) => void;
} | null>(null);

/** 옆 칸이 지금 보이는 일 (작업 줄이 그 일의 한 줄을 그린다) */
export function useBrowseShown(): Shown | null {
  return useContext(BrowseShown)?.shown ?? null;
}

/** 대화 화면이 그 대화의 끝나지 않은 작업(종류 · 상태)을 알린다 (옆 칸이 그 일의 탭만 고르고, 맡기자마자 연다) */
export function useChatTasks(chat: string, team: readonly TeamTask[]): void {
  const report = useContext(ChatTasks);
  const joined = team.map((t) => `${t.taskId}:${t.kind}:${t.status}:${t.version}`).join(',');
  useEffect(() => {
    const rows = joined
      ? joined.split(',').map((line) => {
          const [taskId = '', kind = '', status = '', version = '0'] = line.split(':');
          return { taskId, kind, status, version: Number(version) } as TeamTask;
        })
      : [];
    report?.(chat, rows);
  }, [report, chat, joined]);
}

/** 대화의 작업을 모으는 틀 (ChatPanes) */
export function ChatTasksProvider({
  chat,
  children,
  render,
}: {
  chat: string | null;
  children: ReactNode;
  render: (view: View) => ReactNode;
}) {
  // 대화마다 (옆에 연 대화도 알린다). 본 작업 id는 쌓고(끝난 일의 마지막 화면), 줄은 지금 것만
  const [tasks, setTasks] = useState<ReadonlyMap<string, View>>(new Map());
  const report = useCallback<Report>((from, team) => {
    setTasks((was) => {
      const ids = known(
        was.get(from)?.ids ?? new Set(),
        team.map((t) => t.taskId),
      );
      return new Map(was).set(from, { ids, team });
    });
  }, []);
  const [shown, tell] = useState<Shown | null>(null);
  const browse = useMemo(() => ({ shown, tell }), [shown]);
  const view = chat ? tasks.get(chat) : undefined;
  return (
    <ChatTasks.Provider value={report}>
      <BrowseShown.Provider value={browse}>
        {children}
        {view && view.ids.size > 0 && render(view)}
      </BrowseShown.Provider>
    </ChatTasks.Provider>
  );
}

/** 도는 브라우저 일: 흘려보내기로 바로 받고, 열리지 않으면 가끔 묻는다 */
export function useBrowserLive() {
  const live = useLiveValue('browser-live', () => api<BrowserLive>('GET', LIVE), []);
  const { reload } = live;
  const [pushed, setPushed] = useState<BrowserLive | null>(null);
  const [streaming, setStreaming] = useState(false);
  useEffect(() => {
    if (typeof EventSource === 'undefined') return;
    let source: EventSource | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let fails = 0;
    const open = () => {
      const next = new EventSource(`${LIVE}/stream`);
      source = next;
      next.addEventListener('live', (e) => {
        fails = 0;
        setStreaming(true);
        setPushed(JSON.parse((e as MessageEvent<string>).data) as BrowserLive);
      });
      next.onerror = () => {
        setStreaming(false);
        if (next.readyState !== EventSource.CLOSED) return; // 브라우저가 다시 잇는다
        next.close();
        timer = setTimeout(open, RETRY_MS[Math.min(fails++, RETRY_MS.length - 1)]);
      };
    };
    open();
    return () => {
      source?.close();
      clearTimeout(timer);
    };
  }, []);
  // 흘려보내기가 없는 동안: 바로 한 번, 그 뒤 가끔
  useEffect(() => {
    if (streaming) return;
    void reload();
    const timer = setInterval(() => void reload(), SLOW_MS);
    return () => clearInterval(timer);
  }, [streaming, reload]);
  const data = streaming ? pushed : (live.data ?? pushed);
  return { data, reload, take: setPushed };
}

export function ChatBrowser({ ids, team }: View) {
  const { data, reload, take } = useBrowserLive();
  const holding = useAction();
  const stopping = useAction();
  const tell = useContext(BrowseShown)?.tell;
  const [now, setNow] = useState(() => Date.now());
  const [closed, setClosed] = useState<string | null>(null);
  const [folded, setFolded] = useState(false);
  const [large, setLarge] = useState(false);
  const [last, setLast] = useState<LiveJob | null>(null);
  const [lastTask, setLastTask] = useState<string | null>(null);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), CLOCK_MS);
    return () => clearInterval(timer);
  }, []);

  // 서버가 목록에서 뺀 뒤에도 마지막 화면을 둔다
  const found = data ? jobOf(data.jobs, ids) : null;
  const foundKey = found ? JSON.stringify(found) : '';
  // biome-ignore lint/correctness/useExhaustiveDependencies: 알린 일이 바뀔 때만 (foundKey가 found의 글자)
  useEffect(() => {
    if (found) setLast(found);
  }, [foundKey]);

  const shown = shownOf(data?.jobs ?? [], ids, team, last, now);
  // 작업 줄에 알린다 (보이는 것이 바뀔 때만: 대화 전체를 다시 그리지 않게)
  const shownKey = shown && closed !== shown.taskId ? JSON.stringify(shown) : '';
  // biome-ignore lint/correctness/useExhaustiveDependencies: 보이는 것이 바뀔 때만 (shownKey가 shown의 글자)
  useEffect(() => {
    tell?.(shownKey ? (JSON.parse(shownKey) as Shown) : null);
  }, [shownKey, tell]);
  useEffect(() => () => tell?.(null), [tell]);
  // 새 일이면 다시 펼친다 (닫은 일은 그대로 닫혀 있다)
  useEffect(() => {
    if (!shown || shown.taskId === lastTask) return;
    setLastTask(shown.taskId);
    setFolded(false);
  }, [shown, lastTask]);

  if (!shown || closed === shown.taskId) return null;
  const { job, phase } = shown;
  const own = async (owner: 'me' | 'task') => {
    const reply = await holding.run(
      owner,
      () => api<BrowserLive>('POST', OWNER, { taskId: shown.taskId, owner }),
      { reload },
    );
    if (reply?.ok) take(reply.data);
  };
  const left = minutesLeft(job?.holdUntil ?? null, now);
  const row = team.find((t) => t.taskId === shown.taskId);
  const stop = () => {
    if (!row || !window.confirm('이 브라우저 일을 멈춰요. 하던 일은 이어지지 않아요')) return;
    void stopping.run(
      `stop:${row.taskId}`,
      () => api('POST', `/api/tasks/${row.taskId}/cancel`, { version: row.version }),
      { done: '브라우저 일을 멈췄어요', reload, conflict: '이미 바뀐 작업이에요. 다시 읽었어요' },
    );
  };
  const title = {
    queued: '러너를 기다려요',
    opening: '탭을 여는 중',
    live: 'AI가 쓰는 중',
    held: `내가 쓰는 중 · ${left}분`,
    help: '도와주세요',
    done: '끝난 일의 화면',
  }[phase];

  return (
    <section
      className={large ? 'chat-pane browse large' : 'chat-pane browse'}
      aria-label="일의 브라우저 화면"
      data-folded={folded ? 'on' : 'off'}
      data-phase={phase}
    >
      <div className="chat-pane-bar">
        <b className="chat-browse-title" role="status">
          {title}
        </b>
        {folded ? (
          <button type="button" className="ghost" onClick={() => setFolded(false)}>
            다시 펼치기
          </button>
        ) : (
          <>
            <button type="button" className="ghost" onClick={() => setFolded(true)}>
              접기
            </button>
            <button type="button" className="ghost" onClick={() => setLarge(!large)}>
              {large ? '작게 보기' : '크게 보기'}
            </button>
          </>
        )}
        <button
          type="button"
          className="icon-button"
          aria-label="일의 화면 닫기"
          onClick={() => setClosed(shown.taskId)}
        >
          <Icon name="x" />
        </button>
      </div>
      {!folded && (
        <div className="chat-browse-body">
          {(holding.problem ?? stopping.problem) && (
            <p className="error">{holding.problem ?? stopping.problem}</p>
          )}
          {phase === 'queued' && <p className="note">러너가 일을 받으면 바로 화면이 떠요</p>}
          {phase === 'held' && (
            <p className="note">AI는 기다려요. 다 하면 돌려주기 (10분 동안 손대지 않으면 저절로)</p>
          )}
          {phase === 'help' && (
            <p className="note">
              AI가 막혀 넘겼어요. 화면에서 직접 하고, 대화 카드의 돌려주기를 눌러요
            </p>
          )}
          {job?.tabId ? (
            <ChatBrowseOverlay
              phase={phase}
              job={job}
              left={left}
              busy={holding.busy !== null || stopping.busy !== null}
              onHold={job.canHold ? (owner) => void own(owner) : null}
              onStop={row ? stop : null}
            >
              <Screen
                call={browserCall}
                pin={{
                  tab: job.tabId,
                  open: true,
                  cursor: phase === 'live' ? cursorOf(job) : null,
                }}
              />
            </ChatBrowseOverlay>
          ) : (
            phase === 'opening' && <p className="label-mono loading">탭을 여는 중…</p>
          )}
        </div>
      )}
    </section>
  );
}
