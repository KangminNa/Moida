'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { api } from '../../../_lib/client-api';
import { ago } from '../../../_lib/time-ago';
import { useAction } from '../../../_lib/use-action';
import { useProjectRun, useProjectRuns } from '../../../_task/live';
import { criterionLabel, RUN_STATUS, RUN_STOP } from '../../../_task/run-labels';
import type { ProjectRun } from '../../../_task/types';
import { CHATS_HREF } from '../../menu';

// 프로젝트의 끝까지 칸 (2026-12-11 R3, docs/운영.md 13.7): 가장 최근 끝까지 모드의 상태 · 회차 · 조건마다 통과 · 남은 예산과 멈춤.
// 도는 것이 없으면 시작 칸 (목표 · 명령 이름 · 예산). 보통은 대화에서 Moda가 낸 "끝까지 할까요?" 카드로 시작한다
export function ProjectRunBox({ projectId, open }: { projectId: string; open: boolean }) {
  const runs = useProjectRuns(projectId);
  const act = useAction();
  /** 다시 눌러도 하나 (시작하면 새로) */
  const requestId = useRef(crypto.randomUUID());
  const [made, setMade] = useState(0);
  const last = runs.data?.items[0] ?? null;

  async function start(body: RunStartBody) {
    const started = await act.run(
      'start',
      () =>
        api<ProjectRun>('POST', `/api/projects/${projectId}/runs`, {
          requestId: requestId.current,
          ...body,
        }),
      { done: '끝까지 시작', reload: runs.reload },
    );
    if (started?.ok) {
      requestId.current = crypto.randomUUID();
      setMade((n) => n + 1);
    }
  }

  return (
    <section className="run-box" aria-label="끝까지">
      <header className="row">
        <b>끝까지</b>
        <small>목표와 끝 조건을 걸면 다 통과할 때까지 Moda가 회차를 이어 돌아요</small>
      </header>
      {runs.error && <p className="error">{runs.error}</p>}
      {last && <RunCard run={last} />}
      {open &&
        (last === null || (last.status !== 'running' && last.status !== 'waiting_human')) && (
          <RunStartForm
            key={made}
            busy={act.busy !== null}
            problem={act.problem}
            onSubmit={(body) => void start(body)}
          />
        )}
    </section>
  );
}

function RunCard({ run }: { run: ProjectRun }) {
  const detail = useProjectRun(run.id);
  const act = useAction();
  const latest = detail.data?.checks.at(-1) ?? null;
  const going = run.status === 'running' || run.status === 'waiting_human';
  const status = RUN_STATUS[run.status] ?? run.status;
  const reason = run.stopReason ? ` · ${RUN_STOP[run.stopReason] ?? run.stopReason}` : '';

  function stop() {
    if (!window.confirm('끝까지 모드를 멈출까요? 도는 일과 기다리는 승인을 거둬요')) return;
    void act.run(
      'stop',
      () => api('POST', `/api/project-runs/${run.id}/stop`, { version: run.version }),
      { done: '멈춤', reload: detail.reload },
    );
  }

  return (
    <div className="run-card">
      <p className="row">
        <span className={going ? 'pill on' : 'pill'}>
          {status}
          {reason}
        </span>
        <span>
          {run.turns}/{run.budget.turns}회차 · {run.budget.hours}시간 예산 · {ago(run.startedAt)}{' '}
          시작
        </span>
      </p>
      <p className="run-goal">{run.goal}</p>
      <ul className="run-checks">
        {run.done.map((c, i) => {
          const r = latest?.results[i];
          const mark = r === undefined ? '·' : r.ok ? '통과' : '아직';
          return (
            <li key={criterionLabel(c)} className={r?.ok ? 'ok' : ''}>
              <b>{mark}</b> {criterionLabel(c)}
              {r?.note && <small>{r.note.split('\n')[0]}</small>}
            </li>
          );
        })}
      </ul>
      {act.problem && <p className="error">{act.problem}</p>}
      <div className="row">
        <Link href={`${CHATS_HREF}/${run.chatId}`}>대화 보기</Link>
        {going && (
          <button type="button" className="ghost small" disabled={act.busy !== null} onClick={stop}>
            멈추기
          </button>
        )}
      </div>
    </div>
  );
}

/** 시작 칸이 보내는 것 (requestId는 칸을 가진 쪽이 붙인다) */
type RunStartBody = {
  goal: string;
  done: { kind: string; name?: string }[];
  budget: { hours: number; turns: number };
};

function RunStartForm({
  busy,
  problem,
  onSubmit,
}: {
  busy: boolean;
  problem: string | null;
  onSubmit: (body: RunStartBody) => void;
}) {
  const [goal, setGoal] = useState('');
  const [command, setCommand] = useState('test');
  const [turns, setTurns] = useState(20);
  const [hours, setHours] = useState(8);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const name = command.trim();
    onSubmit({
      goal,
      done: name ? [{ kind: 'command', name }] : [{ kind: 'work_items' }],
      budget: { hours, turns },
    });
  }

  return (
    <form className="run-start stack" onSubmit={submit}>
      <textarea
        value={goal}
        onChange={(e) => setGoal(e.target.value)}
        placeholder="끝낼 일 (예: 로그인 화면을 만들고 pnpm test가 통과하게)"
        rows={3}
        maxLength={4000}
        required
      />
      <div className="row">
        <label>
          끝 조건 명령
          <input
            value={command}
            onChange={(e) => setCommand(e.target.value)}
            placeholder="비우면 일감 모두 끝"
            maxLength={40}
          />
        </label>
        <label>
          회차
          <input
            type="number"
            min={1}
            max={100}
            value={turns}
            onChange={(e) => setTurns(Number(e.target.value))}
          />
        </label>
        <label>
          시간
          <input
            type="number"
            min={1}
            max={48}
            value={hours}
            onChange={(e) => setHours(Number(e.target.value))}
          />
        </label>
      </div>
      {problem && <p className="error">{problem}</p>}
      <button type="submit" className="cta" disabled={busy || !goal.trim()}>
        끝까지 시작
      </button>
    </form>
  );
}
