'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import type { AppRowFound } from '../_community/types';
import { api } from '../_lib/client-api';
import { useAction } from '../_lib/use-action';
import { useLiveValue } from '../_lib/use-live';
import { AppMailTarget, SEND_APP_MAIL } from './AppMailApproval';
import { Stamps } from './ApprovalStamps';
import {
  AskTarget,
  LimitTarget,
  NewsTarget,
  OtherTarget,
  PullTarget,
  RowTarget,
  SEND_NEWS,
} from './ApprovalTargets';
import { ClickTarget, LoginDecide, LoginTarget, PlanTarget } from './BrowserApproval';
import { ChatCardApproval } from './ChatCardApproval';
import { DecisionDecide, DecisionTarget } from './DecisionApproval';
import { HelpDecide, HelpTarget } from './HelpApproval';
import {
  APPROVE_LABELS,
  actionLabel,
  DECIDE,
  HELP_SITE,
  LOGIN_SITE,
  MERGE_PULL,
  PUBLISH_ROW,
  PUBLISH_SITE,
  RAISE_LIMIT,
  START_CODE,
  TASK_STATUS,
  when,
} from './labels';
import { APPROVAL_TOPICS, useAgents } from './live';
import { ApprovalPill } from './parts';
import type { Agent, Approval, TaskDetail } from './types';

const DONE_NOTES: Record<string, string> = {
  approve: '승인됨',
  revise: '수정 요청 전달됨',
  reject: '반려됨',
};
const NO_VALUE = { ok: true, data: null } as const;
/** 승인 직전에 다시 읽은 글이 보던 것과 다르다. 서버에 보내지 않고 이 오류로 멈춘다 */
const POST_MOVED = {
  ok: false,
  status: 0,
  error: { code: 'moved', message: '바뀐 글이에요. 달라진 내용을 확인한 뒤 다시 승인해 주세요' },
} as const;

// 승인 하나. 판단은 에이전트의 메모가 아니라 서버에서 읽은 대상 내용으로 한다.
export function ApprovalDetail({ id }: { id: string }) {
  const approval = useLiveValue(
    `approval:${id}`,
    () => api<Approval>('GET', `/api/approvals/${id}`),
    APPROVAL_TOPICS,
    id,
  );
  const a = approval.data;
  const agents = useAgents();

  if (!a)
    return approval.status === 404 ? (
      <p className="rows-empty">찾을 수 없는 승인</p>
    ) : approval.error ? (
      <p className="error">{approval.error}</p>
    ) : (
      <p className="label-mono loading">불러오는 중…</p>
    );

  return (
    <Loaded
      approval={a}
      agents={agents.data?.agents ?? null}
      reload={approval.reload}
      problem={approval.error}
    />
  );
}

function Loaded({
  approval: a,
  agents,
  reload,
  problem,
}: {
  approval: Approval;
  agents: readonly Agent[] | null;
  reload: () => Promise<void>;
  problem: string | null;
}) {
  const isRow = a.action === PUBLISH_ROW;
  const found = useLiveValue<AppRowFound | null>(
    isRow ? `app-row:${a.target.id}` : 'no-row',
    () =>
      isRow
        ? api<AppRowFound>('GET', `/api/community/admin/rows/${a.target.id}`)
        : Promise.resolve(NO_VALUE),
    [],
  );
  const task = useLiveValue<TaskDetail | null>(
    a.taskId ? `task:${a.taskId}` : 'no-task',
    () => (a.taskId ? api<TaskDetail>('GET', `/api/tasks/${a.taskId}`) : Promise.resolve(NO_VALUE)),
    ['task.task.changed'],
    a.taskId ?? undefined,
  );
  /**
   * 임시 줄은 고쳐도 신호가 없어 화면이 옛 내용일 수 있다.
   * 승인 직전에 다시 읽어 보던 내용과 다르면 멈춘다: 읽지 않은 내용을 승인하지 않게.
   */
  async function unchanged(): Promise<boolean> {
    if (!isRow) return true;
    const fresh = await api<AppRowFound>('GET', `/api/community/admin/rows/${a.target.id}`);
    const same = fresh.ok && fresh.data.row.updated_at === found.data?.row.updated_at;
    if (!same) await found.reload();
    return same;
  }

  const agent = agents?.find((x) => x.id === a.agentId);
  const limitAgent = a.action === RAISE_LIMIT ? agents?.find((x) => x.id === a.target.id) : null;
  const heading =
    isRow && found.data && typeof found.data.row.title === 'string'
      ? found.data.row.title
      : limitAgent
        ? `${limitAgent.name} 월 한도`
        : actionLabel(a.action);

  return (
    <article className="panel" aria-label={heading}>
      <div className="page-head">
        <div className="page-title">
          {heading !== actionLabel(a.action) && (
            <span className="note">{actionLabel(a.action)}</span>
          )}
          <h2>{heading}</h2>
        </div>
        <ApprovalPill status={a.status} />
      </div>
      <Stamps approval={a} requester={agent?.name ?? '서버'} />
      {isRow ? (
        <RowTarget approval={a} found={found.data} status={found.status} error={found.error} />
      ) : a.action === RAISE_LIMIT ? (
        <LimitTarget approval={a} agent={limitAgent ?? null} />
      ) : a.action === MERGE_PULL ? (
        <PullTarget approval={a} />
      ) : a.action === START_CODE ? (
        <AskTarget approval={a} />
      ) : a.action === SEND_APP_MAIL ? (
        <AppMailTarget approval={a} />
      ) : a.action === SEND_NEWS ? (
        <NewsTarget approval={a} />
      ) : a.action === PUBLISH_SITE && a.target.kind === 'browser_click_plan' ? (
        <PlanTarget approval={a} />
      ) : a.action === PUBLISH_SITE ? (
        <ClickTarget approval={a} />
      ) : a.action === LOGIN_SITE ? (
        <LoginTarget approval={a} reload={reload} />
      ) : a.action === HELP_SITE ? (
        <HelpTarget approval={a} />
      ) : a.action === DECIDE ? (
        <DecisionTarget approval={a} />
      ) : a.target.kind === 'chat' ? (
        // 결과 카드 (2차 2단계): 항목을 골라 여기서 정한다 (2026-11-25, 칸반에서 대화로 가지 않게)
        <ChatCardApproval approval={a} />
      ) : (
        <OtherTarget approval={a} />
      )}
      <dl className="kv">
        <dt>요청</dt>
        <dd>{agent ? `${agent.name} 에이전트` : '서버'}</dd>
        <dt>시각</dt>
        <dd>{when(a.createdAt)}</dd>
        {a.decidedAt && (
          <>
            <dt>결정</dt>
            <dd>{when(a.decidedAt)}</dd>
          </>
        )}
        {a.note && (
          <>
            {/* 결정하며 남긴 말이 있으면 서버가 요청 메모를 덮는다 (요청 메모는 실행 로그에 남는다) */}
            <dt>{a.status === 'pending' ? '요청 메모' : '메모'}</dt>
            <dd className="text">{a.note}</dd>
          </>
        )}
        {a.taskId && (
          <>
            <dt>관련 작업</dt>
            <dd>
              <Link href={`/admin/tasks/${a.taskId}`}>{task.data?.title ?? '작업 열기'}</Link>
              {task.data ? ` · ${TASK_STATUS[task.data.status] ?? task.data.status}` : ''}
            </dd>
          </>
        )}
      </dl>
      {problem && <p className="error">{problem}</p>}
      {a.status === 'pending' && a.action === LOGIN_SITE && (
        <LoginDecide approval={a} reload={reload} />
      )}
      {a.status === 'pending' && a.action === HELP_SITE && (
        <HelpDecide approval={a} reload={reload} />
      )}
      {a.status === 'pending' && a.action === DECIDE && (
        <DecisionDecide approval={a} reload={reload} />
      )}
      {a.status === 'pending' &&
        a.action !== LOGIN_SITE &&
        a.action !== HELP_SITE &&
        a.action !== DECIDE &&
        a.target.kind !== 'chat' && (
          <Decide
            approval={a}
            canApprove={!isRow || (found.data !== null && found.error === null)}
            unchanged={unchanged}
            reload={reload}
          />
        )}
    </article>
  );
}

function Decide({
  approval,
  canApprove,
  unchanged,
  reload,
}: {
  approval: Approval;
  canApprove: boolean;
  unchanged: () => Promise<boolean>;
  reload: () => Promise<void>;
}) {
  const action = useAction();
  const [note, setNote] = useState('');
  const [noteProblem, setNoteProblem] = useState<string | null>(null);
  const busy = action.busy !== null;
  const noteBox = useRef<HTMLTextAreaElement>(null);

  function decide(decision: string) {
    action.clear();
    if (decision === 'revise' && !note.trim()) {
      setNoteProblem('고칠 내용을 적어 주세요');
      noteBox.current?.focus();
      return;
    }
    setNoteProblem(null);
    void action.run(
      decision,
      async () =>
        decision === 'approve' && !(await unchanged())
          ? POST_MOVED
          : api<Approval>('POST', `/api/approvals/${approval.id}/decide`, {
              version: approval.version,
              decision,
              ...(note.trim() ? { note: note.trim() } : {}),
            }),
      {
        done: DONE_NOTES[decision] ?? '결정됨',
        reload,
        conflict: '이미 바뀐 승인이에요. 최신 내용을 다시 읽었어요',
      },
    );
  }

  return (
    <div className="decide">
      <div className="field">
        <label htmlFor="approval-note">메모</label>
        <textarea
          ref={noteBox}
          id="approval-note"
          className="input"
          rows={2}
          value={note}
          aria-invalid={noteProblem !== null}
          aria-describedby="approval-note-help"
          onChange={(e) => {
            setNote(e.target.value);
            setNoteProblem(null);
          }}
        />
        <small id="approval-note-help">수정 요청에는 필수</small>
        {noteProblem && <p className="error">{noteProblem}</p>}
      </div>
      {action.problem && <p className="error">{action.problem}</p>}
      {approval.action === MERGE_PULL && (
        <p className="note">서버는 머지하지 않아요. GitHub에서 PR을 리뷰 · 머지한 뒤 눌러 주세요</p>
      )}
      <div className="row">
        <button
          type="button"
          className="cta small"
          disabled={busy || !canApprove}
          onClick={() => decide('approve')}
        >
          {APPROVE_LABELS[approval.action] ?? '승인'}
        </button>
        <button type="button" className="ghost" disabled={busy} onClick={() => decide('revise')}>
          수정 요청
        </button>
        <button type="button" className="ghost" disabled={busy} onClick={() => decide('reject')}>
          반려
        </button>
      </div>
    </div>
  );
}
