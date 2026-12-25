'use client';

import { useState } from 'react';
import { api } from '../../../_lib/client-api';
import { useAction } from '../../../_lib/use-action';
import { when } from '../../../_task/labels';
import { useProjectHooks } from '../../../_task/live';
import type { HookPanel, HookPoints } from '../../../_task/types';
import { HooksEditor } from './HooksEditor';

const CONFLICT = '이미 바뀐 훅이에요. 최신 내용을 다시 읽었어요';
const SOURCE_LABELS: Record<string, string> = {
  moida: 'Moida 전체',
  project: '이 프로젝트',
  repo: '저장소 파일',
};
const ACTION_LABELS: Record<string, string> = { block: '막음', ask: '승인 받기' };

type HookSet = NonNullable<HookPanel['project']>;
interface HookRule {
  tool: string;
  match?: Record<string, string>;
  action: string;
  reason?: string;
}

function ruleLine(rule: HookRule): string {
  const only = Object.entries(rule.match ?? {}).map(([field, text]) => `${field}에 "${text}"`);
  const when = only.length > 0 ? ` [${only.join(', ')}]` : '';
  const why = rule.reason ? ` (${rule.reason})` : '';
  return `before_tool: ${rule.tool}${when} → ${ACTION_LABELS[rule.action] ?? rule.action}${why}`;
}

/** 한 벌의 네 지점을 줄로: 비었으면 "없음" */
function Points({ points }: { points: HookPoints | null }) {
  if (!points) return <p className="note">없음</p>;
  const lines = [
    points.on_start.note && `지킬 것: ${points.on_start.note}`,
    ...points.on_start.run.map((l) => `on_start: ${l}`),
    ...points.before_tool.map((r) => ruleLine(r as HookRule)),
    ...points.after_change.map((l) => `after_change: ${l}`),
    ...points.before_finish.map((l) => `before_finish: ${l}`),
  ].filter((l): l is string => Boolean(l));
  if (lines.length === 0) return <p className="note">없음</p>;
  return (
    <ul className="list">
      {lines.map((line) => (
        <li key={line}>
          <code>{line}</code>
        </li>
      ))}
    </ul>
  );
}

// 프로젝트의 훅 칸 (docs/운영.md D28 · 13.5 P5): 출처마다 한 벌(Moida 전체 · 이 프로젝트 · 저장소의 .moida/hooks.json)과
// 저장소 설정 · 프로젝트 명령에서 오는 것, 최근 막힘. Moida 전체와 이 프로젝트의 훅은 관리자가 여기서 고치고(에이전트는 제안만),
// 저장소 파일의 훅은 코드 작업의 러너가 읽어 알린 것이라 읽기만 한다
export function HooksPanel({ projectId }: { projectId: string }) {
  const hooks = useProjectHooks(projectId);
  const save = useAction();
  const [editing, setEditing] = useState<'moida' | 'project' | null>(null);
  const h = hooks.data;

  async function put(target: 'moida' | 'project', current: HookSet | null, body: object) {
    const path = target === 'moida' ? '/api/hooks' : `/api/projects/${projectId}/hooks`;
    const reply = await save.run(
      target,
      () => api('PUT', path, { hooks: body, version: current?.version ?? 0 }),
      { done: '훅 저장', reload: hooks.reload, conflict: CONFLICT },
    );
    if (reply?.ok) setEditing(null);
  }

  async function release(set: HookSet) {
    if (!window.confirm(`규칙 ${set.held.length}개를 뺄까요? 이제 막거나 승인받지 않아요`)) return;
    await save.run(
      'release',
      () => api('POST', `/api/projects/${projectId}/hooks/release`, { version: set.version }),
      { done: '규칙 빼기', reload: hooks.reload, conflict: CONFLICT },
    );
  }

  if (!h)
    return hooks.error ? (
      <p className="error">{hooks.error}</p>
    ) : (
      <p className="label-mono loading">불러오는 중…</p>
    );

  const sets: ['moida' | 'project' | 'repo', HookSet | null][] = [
    ['moida', h.moida],
    ['project', h.project],
    ['repo', h.repo],
  ];
  const fromCommands = [
    ...h.from_commands.on_start.map((l) => `on_start: ${l}`),
    ...h.from_commands.before_finish.map((l) => `before_finish: ${l}`),
  ];
  return (
    <section className="panel stack" aria-label="훅">
      <h2>훅</h2>
      <p className="note">
        일을 시작할 때 · 도구를 부르기 전 · 고친 뒤 · 끝내기 전에 서버와 러너가 지키는 규칙이에요.
        막히거나 떨어진 것은 일 기록과 결과 카드에 남아요
      </p>
      {sets.map(([source, set]) => (
        <div key={source} className="stack">
          <div className="row">
            <h3>{SOURCE_LABELS[source]}</h3>
            {set && <span className="label-mono">고침 {when(set.updated_at)}</span>}
            {source !== 'repo' && (
              <button
                type="button"
                className="ghost"
                onClick={() => setEditing((now) => (now === source ? null : source))}
              >
                {editing === source ? '닫기' : '편집'}
              </button>
            )}
          </div>
          {source !== 'repo' && editing === source ? (
            <HooksEditor
              key={set?.version ?? 0}
              points={set?.hooks ?? null}
              busy={save.busy !== null}
              saved={false}
              problem={save.problem}
              onSubmit={(body) => void put(source, set, body)}
            />
          ) : (
            <Points points={set?.hooks ?? null} />
          )}
          {source === 'moida' && editing === 'moida' && (
            <p className="note">모든 프로젝트의 일에 붙어요</p>
          )}
          {source === 'repo' && (
            <p className="note">저장소의 .moida/hooks.json, 코드 작업이 읽어 알려요</p>
          )}
          {set && set.held.length > 0 && (
            <div className="stack">
              <p className="note">
                저장소 파일에서 빠지거나 느슨해진 규칙이에요. 확인하고 뺄 때까지 그대로 지켜요
              </p>
              <ul className="list">
                {set.held.map((rule) => (
                  <li key={JSON.stringify(rule)}>
                    <code>{ruleLine(rule as HookRule)}</code>
                  </li>
                ))}
              </ul>
              <div className="row">
                <button
                  type="button"
                  className="ghost small"
                  disabled={save.busy !== null}
                  onClick={() => void release(set)}
                >
                  규칙 빼기
                </button>
              </div>
            </div>
          )}
        </div>
      ))}
      <div className="stack">
        <h3>프로젝트 명령에서</h3>
        {fromCommands.length === 0 ? (
          <p className="note">없음</p>
        ) : (
          <ul className="list">
            {fromCommands.map((line) => (
              <li key={line}>
                <code>{line}</code>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="stack">
        <h3>최근 막힘</h3>
        {h.blocks.length === 0 ? (
          <p className="rows-empty">없음</p>
        ) : (
          <ul className="list">
            {h.blocks.map((b) => (
              <li key={b.id}>
                <code>{b.tool}</code> {ACTION_LABELS[b.action] ?? b.action} ·{' '}
                {SOURCE_LABELS[b.source] ?? b.source}
                {b.reason ? ` · ${b.reason}` : ''} · {when(b.created_at)}
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
