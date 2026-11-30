'use client';

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { useLiveValue } from '../../_lib/use-live';
import { Screen } from '../../_plugins/installed/browser-tabs/Screen';
import { callFor } from '../../_plugins/packages';
import type { BrowserLive } from '../../_task/types';
import { Icon } from '../../_ui/Icon';
import { FOLD_MS, jobOf, known, phaseOf } from './chat-browser';

// 대화 옆 칸 브라우저 화면 (2026-11-30): 크게 보는 대화의 사이트 일이 시작되면 옆 칸에 그 일의 탭이 저절로 열린다.
// 그 일의 탭만 보인다 (서버가 알린 일 → 탭 id, chat-browser.ts). 화면은 패키지의 Screen(pin, 누르고 칠 수 있다)이라
// 승인 카드 · 같이 하기 카드가 오면 이 칸에서 바로 조작한다. 일이 끝나면 마지막 화면을 잠깐 보인 뒤 접는다(다시 펼치기).
// 사람이 그 사이트를 쓰는 중이라 일이 기다리면 알리고, 10분이 넘으면 [지금 하게 하기](사람 우선 무시)를 띄운다.
// 폰 폭에서는 대화 위의 접히는 카드다 (globals.css .chat-pane.browse)

const browserCall = callFor('browser-tabs');
/** 도는 일 · 탭을 다시 묻는 간격 (서버 메모리 읽기라 가볍다) */
const POLL_MS = 3_000;

type Report = (chat: string, ids: readonly string[]) => void;
const ChatTasks = createContext<Report | null>(null);

/** 대화 화면이 그 대화의 도는 작업 id를 알린다 (옆 칸이 그 일의 탭만 고른다) */
export function useChatTasks(chat: string, ids: readonly string[]): void {
  const report = useContext(ChatTasks);
  const joined = ids.join(',');
  useEffect(() => {
    report?.(chat, joined ? joined.split(',') : []);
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
  render: (ids: ReadonlySet<string>) => ReactNode;
}) {
  // 대화마다 (옆에 연 대화도 알린다)
  const [tasks, setTasks] = useState<ReadonlyMap<string, ReadonlySet<string>>>(new Map());
  const report = useCallback<Report>((from, ids) => {
    setTasks((was) => new Map(was).set(from, known(was.get(from) ?? new Set(), ids)));
  }, []);
  const ids = chat ? tasks.get(chat) : undefined;
  return (
    <ChatTasks.Provider value={report}>
      {children}
      {ids && ids.size > 0 && render(ids)}
    </ChatTasks.Provider>
  );
}

export function ChatBrowser({ ids }: { ids: ReadonlySet<string> }) {
  const live = useLiveValue(
    'browser-live',
    () => api<BrowserLive>('GET', '/api/p/browser-tabs/screen/live'),
    [],
  );
  const { reload } = live;
  useEffect(() => {
    const timer = setInterval(() => void reload(), POLL_MS);
    return () => clearInterval(timer);
  }, [reload]);
  const yielding = useAction();
  const job = live.data ? jobOf(live.data.jobs, ids) : null;
  const [closed, setClosed] = useState<string | null>(null);
  const [folded, setFolded] = useState(false);
  const [large, setLarge] = useState(false);
  const lastTask = useRef<string | null>(null);

  // 새 일이면 다시 펼친다. 끝났으면 마지막 화면을 잠깐 보인 뒤 접는다
  useEffect(() => {
    if (!job) return;
    if (job.taskId !== lastTask.current) {
      lastTask.current = job.taskId;
      setFolded(false);
    }
    if (!job.done) return;
    const timer = setTimeout(() => setFolded(true), FOLD_MS);
    return () => clearTimeout(timer);
  }, [job]);

  if (!job || closed === job.taskId) return null;
  const phase = phaseOf(job, Date.now());
  const go = (domain: string) =>
    yielding.run('yield', () => api('POST', '/api/p/browser-tabs/screen/yield', { domain }), {
      reload,
    });

  return (
    <section
      className={large ? 'chat-pane browse large' : 'chat-pane browse'}
      aria-label="일의 브라우저 화면"
      data-folded={folded ? 'on' : 'off'}
    >
      <div className="chat-pane-bar">
        <b className="chat-browse-title">{phase === 'done' ? '끝난 일의 화면' : '일하는 화면'}</b>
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
          onClick={() => setClosed(job.taskId)}
        >
          <Icon name="x" />
        </button>
      </div>
      {!folded && (
        <div className="chat-browse-body">
          {job.waiting && (
            <div className="note" role="status">
              {job.waiting}: 브라우저를 쓰는 중이라 기다려요
              {phase === 'stuck' && (
                <button
                  type="button"
                  className="cta"
                  disabled={yielding.busy !== null}
                  onClick={() => go(job.waiting ?? '')}
                >
                  지금 하게 하기
                </button>
              )}
              {yielding.problem && <p className="error">{yielding.problem}</p>}
            </div>
          )}
          {job.tabId ? (
            <Screen call={browserCall} pin={{ tab: job.tabId, open: true }} />
          ) : (
            !job.waiting && <p className="label-mono loading">탭을 여는 중…</p>
          )}
        </div>
      )}
    </section>
  );
}
