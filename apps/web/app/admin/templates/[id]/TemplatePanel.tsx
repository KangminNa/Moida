'use client';

import { useState } from 'react';
import { api } from '../../../_lib/client-api';
import { useAction } from '../../../_lib/use-action';
import { when } from '../../../_task/labels';
import { useProjects } from '../../../_task/live';
import { TEMPLATE_KIND_LABELS } from '../../../_workshop/labels';
import { useTemplate } from '../../../_workshop/live';
import type { TemplateDetail, TemplateProposal } from '../../../_workshop/types';
import { type TemplateBody, TemplateForm } from '../TemplateForm';

const CONFLICT = '이미 바뀐 템플릿이에요. 최신 내용을 다시 읽었어요';

/** 규칙 한 줄 (글 템플릿) */
function rulesText(rules: unknown): string {
  const r = (rules ?? {}) as Record<string, unknown>;
  return (
    [
      Array.isArray(r.banned) && r.banned.length > 0 ? `금지 ${r.banned.join(', ')}` : null,
      typeof r.minChars === 'number' ? `${r.minChars}자 이상` : null,
      typeof r.maxChars === 'number' ? `${r.maxChars}자 이하` : null,
      typeof r.headingMax === 'number' ? `제목 ${r.headingMax}단계까지` : null,
    ]
      .filter(Boolean)
      .join(' · ') || '규칙 없음'
  );
}

// 템플릿 하나 (작업장 W4a, docs/작업장.md 15.1): 마지막 버전의 내용, 회고 에이전트의 제안(받으면 새 버전), 버전 기록.
// 버전은 추가만 한다. 보관하면 작업이 새로 고르지 못하고 일에도 실리지 않는다
export function TemplatePanel({ id }: { id: string }) {
  const detail = useTemplate(id);
  const projects = useProjects();
  const save = useAction();
  const [editing, setEditing] = useState(false);
  const t = detail.data;

  async function addVersion(d: TemplateDetail, body: TemplateBody): Promise<boolean> {
    const { guide, rules, html, css, width, height, note } = body;
    const reply = await save.run(
      'version',
      () =>
        api('POST', `/api/templates/${id}/versions`, {
          baseN: d.lastN,
          guide,
          rules,
          html,
          css,
          width,
          height,
          note,
        }),
      { done: '새 버전 저장', reload: detail.reload, conflict: CONFLICT },
    );
    if (reply?.ok) setEditing(false);
    return !!reply?.ok;
  }

  function archive(d: TemplateDetail, archived: boolean) {
    if (archived && !window.confirm(`${d.name} 템플릿을 보관할까요? 다시 되살릴 수 있어요`)) return;
    void save.run(
      'archive',
      () => api('POST', `/api/templates/${id}/archive`, { version: d.version, archived }),
      {
        done: archived ? '템플릿 보관' : '템플릿 되살림',
        reload: detail.reload,
        conflict: CONFLICT,
      },
    );
  }

  function decide(p: TemplateProposal, accept: boolean) {
    void save.run(
      `${accept ? 'accept' : 'reject'}:${p.id}`,
      () =>
        api('POST', `/api/template-proposals/${p.id}/${accept ? 'accept' : 'reject'}`, {
          version: p.version,
        }),
      { done: accept ? '제안 받음' : '제안 버림', reload: detail.reload, conflict: CONFLICT },
    );
  }

  if (!t)
    return detail.error ? (
      <p className="error">{detail.error}</p>
    ) : (
      <p className="label-mono loading">불러오는 중…</p>
    );
  const latest = t.versions[0] ?? null;
  const project = projects.data?.items.find((p) => p.id === t.projectId) ?? null;
  const pending = t.proposals.filter((p) => p.state === 'pending');

  return (
    <>
      <header className="page-head">
        <div>
          <h1>
            {t.name} <span className="pill">{TEMPLATE_KIND_LABELS[t.kind]}</span>{' '}
            {t.archivedAt && <span className="pill">보관한 템플릿</span>}
          </h1>
          <p>{[`v${t.lastN}`, project?.name ?? '모든 작업'].join(' · ')}</p>
        </div>
        {!editing && (
          <div className="row">
            {!t.archivedAt && (
              <button type="button" className="ghost" onClick={() => setEditing(true)}>
                새 버전
              </button>
            )}
            <button
              type="button"
              className="ghost"
              disabled={save.busy !== null}
              onClick={() => archive(t, !t.archivedAt)}
            >
              {t.archivedAt ? '되살리기' : '보관'}
            </button>
          </div>
        )}
      </header>
      {editing && (
        <TemplateForm
          key={t.lastN}
          line={t}
          latest={latest}
          projects={[]}
          busy={save.busy !== null}
          problem={save.problem}
          onSubmit={(body) => addVersion(t, body)}
          onClose={() => {
            save.clear();
            setEditing(false);
          }}
        />
      )}
      {!editing && save.problem && <p className="error">{save.problem}</p>}
      {pending.length > 0 && (
        <section className="stack" aria-label="회고의 제안">
          <h2>회고의 제안 {pending.length}</h2>
          {pending.map((p) => (
            <article key={p.id} className="panel stack">
              <small className="note">
                {p.roomName ?? '작업'} · v{p.baseN} 기준 · {when(p.createdAt)}
                {p.baseN !== t.lastN ? ' · 그 뒤 템플릿이 바뀌어 받을 수 없어요' : ''}
              </small>
              <p>{p.reason}</p>
              {t.kind === 'post' && <small>규칙: {rulesText(p.rules)}</small>}
              <pre className="mono">{p.guide || '(안내 없음)'}</pre>
              <div className="row">
                <button
                  type="button"
                  className="cta small"
                  disabled={save.busy !== null || p.baseN !== t.lastN}
                  onClick={() => decide(p, true)}
                >
                  받기 (v{t.lastN + 1})
                </button>
                <button
                  type="button"
                  className="ghost"
                  disabled={save.busy !== null}
                  onClick={() => decide(p, false)}
                >
                  버리기
                </button>
              </div>
            </article>
          ))}
        </section>
      )}
      {latest && (
        <section className="panel stack" aria-label="마지막 버전">
          <h2>v{latest.n}</h2>
          {t.kind === 'post' && <small>규칙: {rulesText(latest.rules)}</small>}
          {t.kind === 'card' && (
            <small>
              {latest.width} × {latest.height}px
            </small>
          )}
          <pre className="mono">{latest.guide || '(안내 없음)'}</pre>
          {latest.html && <pre className="mono">{latest.html}</pre>}
          {latest.css && <pre className="mono">{latest.css}</pre>}
        </section>
      )}
      <section className="stack" aria-label="버전">
        <h2>버전</h2>
        <ul className="list">
          {t.versions.map((v) => (
            <li key={v.id} className="list-cell">
              <small>
                v{v.n} · {v.byKind === 'agent' ? '회고 제안' : '관리자'}
                {v.note ? ` · ${v.note}` : ''} · {when(v.createdAt)}
              </small>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
