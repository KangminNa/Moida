'use client';

import Link from 'next/link';
import { api } from '../../_lib/client-api';
import { useLiveValue } from '../../_lib/use-live';
import type { SkillRole } from '../../_task/types';

type Line = Pick<SkillRole['skills'][number], 'tasks' | 'done' | 'failed' | 'score'>;

const scoreOf = (s: Line, min: number) =>
  s.score === null
    ? `판단 보류 · 끝난 일 ${s.done + s.failed}개 (${min}개부터)`
    : `한 번에 통과 ${s.score}% · 일 ${s.tasks}개`;

const versionOf = (v: SkillRole['skills'][number]['versions'][number]) =>
  v.source === 'console' ? `콘솔 버전 ${v.revision}` : `저장소 버전 ${(v.hash ?? '').slice(0, 7)}`;

// 역할 하나의 성장 기록 (2026-11-28 역할마다 스킬을 키운다): 그 역할을 키우는 스킬마다 최근 점수와 버전마다 통과율.
// 일꾼 화면의 역할 일꾼 카드에서 "스킬 · 성장"으로 온다 (/admin/skills?role=<역할>)
export function RoleGrowth({ role }: { role: string }) {
  const read = useLiveValue(
    `skill-role:${role}`,
    () => api<SkillRole>('GET', `/api/skill-roles/${encodeURIComponent(role)}`),
    [],
  );
  const data = read.data;
  if (read.error) return <p className="error">{read.error}</p>;
  if (!data) return <p className="label-mono loading">불러오는 중…</p>;
  return (
    <section className="panel stack" aria-label="역할의 스킬">
      <div className="row">
        <h2>
          {data.roleName ?? role}의 스킬 · 최근 {data.scoreDays}일
        </h2>
        <span className="grow" />
        <Link className="text-button" href="/admin/skills">
          모든 스킬
        </Link>
      </div>
      {data.skills.length === 0 ? (
        <p className="rows-empty">이 역할을 키우는 스킬 없음</p>
      ) : (
        <ol className="list">
          {data.skills.map((s) => (
            <li key={s.name} className="list-cell stack">
              <div className="row">
                <b>{s.name}</b>
                {s.retired && <span className="label-mono">내림</span>}
                <span className="label-mono">{scoreOf(s, data.scoreMinFinished)}</span>
              </div>
              <p className="clamp">{s.description}</p>
              {s.versions.map((v) => (
                <span key={`${v.source}:${v.revision}:${v.hash}`} className="label-mono">
                  {versionOf(v)} · {scoreOf(v, data.scoreMinFinished)}
                </span>
              ))}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
