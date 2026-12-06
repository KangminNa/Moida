import { useCallback, useEffect, useState } from 'react';
import type { Props } from './browser-types';
import { Screen } from './Screen';

// 콘솔 옆 칸의 서버 브라우저 (콘솔 U2 2026-12-06, 목록 파일 menu.aside): 어느 화면에서든 독의 "브라우저"로 오른쪽에 연다.
// 화면은 Screen(full: 탭 줄 · 주소 · 그림)을 칸 폭에 맞추고, 위에 도는 브라우저 일 한 줄(누가 쓰는 중 · 단계)과
// [내가 조작] · [돌려주기]를 둔다 (screen/live · screen/owner, 대화 옆 칸과 같은 길).
// 칸이 닫히면 이 화면이 사라져 그림 흘려받기(SSE)와 묻기가 함께 끝난다.
// 로그인 카드처럼 승인이 필요한 것은 승인 화면 · 대화에서 한다 (비밀값은 사람이 카드 칸에 직접, 원칙 8)

/** 도는 일을 다시 묻는 간격 */
const POLL_MS = 10_000;

/** 서버 live-views.ts의 screen/live 답에서 이 칸이 쓰는 것 */
type LiveJob = {
  taskId: string;
  done: boolean;
  help: boolean;
  owner: 'task' | 'me';
  canHold: boolean;
  step: { kind: string; at: string } | null;
  startedAt: string;
};

/** 러너 cdp-step.ts의 단계 이름 */
const STEPS: Record<string, string> = {
  read: '페이지 읽는 중',
  look: '화면 보는 중',
  click: '누르는 중',
  type: '입력하는 중',
  scroll: '굴리는 중',
  navigate: '이동하는 중',
};

function jobsOf(data: unknown): LiveJob[] {
  const jobs = (data as { jobs?: LiveJob[] } | null)?.jobs;
  return Array.isArray(jobs) ? jobs : [];
}

/** 지금 칸에 보일 일: 끝나지 않은 것 중 마지막 */
function liveOf(jobs: readonly LiveJob[]): LiveJob | null {
  return jobs.filter((j) => !j.done).at(-1) ?? null;
}

function lineOf(job: LiveJob): string {
  if (job.help) return '에이전트가 도움을 기다려요';
  if (job.owner === 'me') return '내가 조작하는 중 · 에이전트는 기다려요';
  return `에이전트가 쓰는 중 · ${job.step ? (STEPS[job.step.kind] ?? '일하는 중') : '일하는 중'}`;
}

export default function BrowserAside({ call, notify }: Props) {
  const [job, setJob] = useState<LiveJob | null>(null);
  const [busy, setBusy] = useState(false);

  const read = useCallback(async () => {
    const reply = await call('GET', 'screen/live');
    if (reply.ok) setJob(liveOf(jobsOf(reply.data)));
  }, [call]);

  useEffect(() => {
    void read();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void read();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [read]);

  async function own(owner: 'me' | 'task') {
    if (!job) return;
    setBusy(true);
    const reply = await call('POST', 'screen/owner', { taskId: job.taskId, owner });
    setBusy(false);
    if (!reply.ok) return notify(reply.message);
    setJob(liveOf(jobsOf(reply.data)));
  }

  return (
    <div className="browser-aside-body">
      {job && (
        <div className="browser-aside-who" role="status">
          <span className={job.owner === 'me' ? 'dot' : 'dot run'} aria-hidden="true" />
          <span className="clamp-1">{lineOf(job)}</span>
          {job.canHold &&
            (job.owner === 'me' ? (
              <button
                type="button"
                className="ghost small"
                disabled={busy}
                onClick={() => own('task')}
              >
                돌려주기
              </button>
            ) : (
              <button type="button" className="cta small" disabled={busy} onClick={() => own('me')}>
                내가 조작
              </button>
            ))}
        </div>
      )}
      <Screen call={call} full />
    </div>
  );
}
