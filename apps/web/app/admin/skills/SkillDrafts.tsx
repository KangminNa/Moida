'use client';

import { useState } from 'react';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { useLiveValue } from '../../_lib/use-live';
import type { SkillDraft, SkillDraftDecided, SkillDraftList } from '../../_task/types';
import { type SkillImportBody, SkillImportForm } from './SkillImportForm';

const CONFLICT = '이미 정한 제안이에요. 최신 목록을 다시 읽었어요';
const dateOf = (iso: string) => new Date(iso).toLocaleDateString('ko-KR');

/** 제안한 일의 상태: 받아들이는 것은 그 일이 끝난 뒤 (확인을 통과한 방법만) */
function taskLine(d: SkillDraft): string {
  if (!d.task) return '바깥에서 가져옴';
  if (d.task.status !== 'done') return '일이 끝나기를 기다림';
  return d.task.passed ? '일이 수정 요청 없이 끝남' : '일이 끝남 · 수정 요청이 있었음';
}

/** 이 제안이 어떻게 반영되는지: 시범 중 · 직접 정함 · 일이 끝나면 시범 (Moda 2 S4c) */
function pathLine(d: SkillDraft, share: number, days: number): string {
  if (d.status === 'piloting')
    return `버전 ${d.revision} 시범 중: 일의 ${share}%에 쓰고, 지금 버전보다 나쁘지 않으면 저절로 반영 (${days}일 안에 견줄 일이 모이지 않으면 거둠)`;
  if (d.ownerReason) return `직접 정해요: ${d.ownerReason}`;
  return d.isNew ? '일이 끝나면 새 스킬로 바로 더함' : '일이 끝나면 시범으로 감';
}

// 에이전트가 제안한 스킬 (2026-11-28 역할마다 스킬을 키운다): 새 스킬 · 새 버전 · 내리기. 받아들이면 바로 콘솔 버전이 생기거나 내려진다.
// 시범 중인 제안(Moda 2 S4c)은 저절로 반영 · 되돌림되고, 기다리지 않고 지금 반영하거나 되돌릴 수도 있다.
// 서버 검사의 주의(비밀값을 묻는 말 · 승인을 건너뛰는 말 · 바깥으로 보내는 말)와 출처를 함께 보인다
export function SkillDrafts({ onChanged }: { onChanged: () => Promise<void> }) {
  const read = useLiveValue(
    'skill-drafts',
    () => api<SkillDraftList>('GET', '/api/skill-drafts'),
    [],
  );
  const action = useAction();
  const [open, setOpen] = useState<string | null>(null);
  const drafts = read.data?.drafts ?? [];
  const waiting = drafts.filter((d) => d.status === 'open' || d.status === 'piloting');
  const pilot = read.data?.pilot ?? { share: 0, daysMax: 0 };
  const reload = () => Promise.all([read.reload(), onChanged()]);

  const decide = (d: SkillDraft, verb: 'adopt' | 'dismiss') =>
    action.run(
      `${verb}:${d.id}`,
      () =>
        api<SkillDraftDecided>('POST', `/api/skill-drafts/${d.id}/${verb}`, {
          version: d.version,
        }),
      {
        done: `${d.name}: ${verb === 'adopt' ? '받아들임' : d.status === 'piloting' ? '되돌림' : '버림'}`,
        reload,
        conflict: CONFLICT,
      },
    );

  const importFrom = (body: SkillImportBody) =>
    action.run('import', () => api('POST', '/api/skill-drafts/import', body), {
      done: '가져왔어요: 아래 제안에서 받아들이면 반영돼요',
      reload,
    });

  if (read.error) return <p className="error">{read.error}</p>;
  return (
    <section aria-label="에이전트가 제안한 스킬">
      <SkillImportForm busy={action.busy !== null} onSubmit={importFrom} />
      {action.problem && <p className="error">{action.problem}</p>}
      {waiting.length > 0 && (
        <h2 className="label-mono">에이전트가 제안한 스킬 · {waiting.length}</h2>
      )}
      <ol className="list">
        {waiting.map((d) => (
          <li key={d.id} className="list-cell stack">
            <div className="row">
              <b>{d.name}</b>
              <span className="label-mono">
                {d.action === 'retire' ? '내리기' : d.isNew ? '새 스킬' : '새 버전'}
                {d.roleName ? ` · ${d.roleName}` : ''} · {d.agentName ?? '에이전트'} ·{' '}
                {dateOf(d.createdAt)}
              </span>
            </div>
            <p>{d.description}</p>
            {d.note && <p className="note">{d.note}</p>}
            {d.sourceUrl && (
              <a href={d.sourceUrl} target="_blank" rel="noopener noreferrer">
                출처 {d.sourceUrl}
              </a>
            )}
            <span className="label-mono">
              {d.task ? `${d.task.title} · ` : ''}
              {taskLine(d)}
            </span>
            <span className="label-mono">{pathLine(d, pilot.share, pilot.daysMax)}</span>
            {d.risks.map((r) => (
              <p key={r} className="warn">
                주의: {r}
              </p>
            ))}
            {d.stale && <p className="warn">제안한 뒤 이 스킬이 바뀌었어요. 버리고 다시 받아요</p>}
            {d.body && (
              <button
                type="button"
                className="ghost"
                aria-expanded={open === d.id}
                onClick={() => setOpen(open === d.id ? null : d.id)}
              >
                {open === d.id ? '본문 닫기' : '본문 보기'}
              </button>
            )}
            {open === d.id && d.body && (
              <textarea
                className="input"
                rows={14}
                readOnly
                aria-label={`${d.name} 본문`}
                value={d.body}
              />
            )}
            <div className="row">
              <button
                type="button"
                className="cta small"
                disabled={
                  action.busy !== null || (d.task !== null && d.task.status !== 'done') || d.stale
                }
                onClick={() => decide(d, 'adopt')}
              >
                {d.status === 'piloting' ? '지금 반영' : '받아들이기'}
              </button>
              <button
                type="button"
                className="ghost"
                disabled={action.busy !== null}
                onClick={() => decide(d, 'dismiss')}
              >
                {d.status === 'piloting' ? '되돌리기' : '버리기'}
              </button>
            </div>
          </li>
        ))}
      </ol>
    </section>
  );
}
