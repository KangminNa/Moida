'use client';

import { useHubCommandRevisions } from '../../../_hub/live';
import type { HubCommand } from '../../../_hub/types';
import { api } from '../../../_lib/client-api';
import { ago } from '../../../_lib/time-ago';
import type { Action } from '../../../_lib/use-action';

const BY_LABEL: Record<string, string> = { seed: '첫 책', moda: 'Moda', human: '사람' };

/** 명령 하나: 켜기 · 끄기, 버전들과 고르기 · 고정 풀기 */
export function CommandDetail({ command, action }: { command: HubCommand; action: Action }) {
  const revisions = useHubCommandRevisions(command.name);
  const { reload } = revisions;
  const path = `/api/hub-commands/${encodeURIComponent(command.name)}/state`;

  const turn = () => {
    if (
      !command.disabled &&
      !window.confirm(`${command.name}을 끌까요? Moda가 부르지 못하고, 다시 켜면 돌아와요`)
    )
      return;
    void action.run(`turn:${command.name}`, () => api('POST', path, { on: command.disabled }), {
      done: command.disabled ? '켰어요' : '껐어요',
      reload,
    });
  };
  const pick = (revision: number | null) =>
    void action.run(`pick:${command.name}`, () => api('POST', path, { pick: revision }), {
      done: revision === null ? '고정을 풀었어요' : `v${revision}로 고정했어요`,
      reload,
    });

  return (
    <div className="panel">
      <header className="row">
        <b>{command.name}</b>
        <span className="pill">지금 v{command.revision}</span>
        <button
          type="button"
          className="ghost small"
          disabled={action.busy !== null}
          onClick={turn}
        >
          {command.disabled ? '켜기' : '끄기'}
        </button>
        {command.pinned && (
          <button
            type="button"
            className="ghost small"
            disabled={action.busy !== null}
            onClick={() => pick(null)}
          >
            고정 풀기
          </button>
        )}
      </header>
      <p className="note">{command.summary}</p>
      <p className="note">
        칸: {(command.params as { name: string }[]).map((p) => p.name).join(', ') || '없음'} · 만든
        쪽 {BY_LABEL[command.createdBy] ?? command.createdBy}
      </p>
      {revisions.error && <p className="error">{revisions.error}</p>}
      {revisions.data === null ? (
        <p className="label-mono loading">불러오는 중…</p>
      ) : revisions.data.revisions.length === 0 ? (
        <p className="note rows-empty">아직 쓰이지 않은 첫 책의 명령 (버전 1)</p>
      ) : (
        <ul className="list book-list" aria-label="버전">
          {revisions.data.revisions.map((r) => (
            <li key={r.revision}>
              <div className="row">
                <b>v{r.revision}</b>
                <span className="note">
                  {BY_LABEL[r.by] ?? r.by} · {ago(r.createdAt)}
                </span>
                {r.revision === command.revision ? (
                  <span className="pill">지금</span>
                ) : (
                  <button
                    type="button"
                    className="ghost small"
                    disabled={action.busy !== null}
                    onClick={() => pick(r.revision)}
                  >
                    이 버전으로
                  </button>
                )}
              </div>
              {r.note && <p className="note">{r.note}</p>}
              <details>
                <summary className="note">틀</summary>
                <pre className="code">{JSON.stringify(r.template, null, 2)}</pre>
              </details>
            </li>
          ))}
        </ul>
      )}
      <p className="note">
        버전을 고르면 고정돼 큐가 새 버전을 쌓기만 하고 바꾸지 않아요. 바꾸면 연결된 컴퓨터에 새
        목록이 가요
      </p>
    </div>
  );
}
