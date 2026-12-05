'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { when } from '../../_task/labels';
import { useProjects } from '../../_task/live';
import { TEMPLATE_KIND_LABELS } from '../../_workshop/labels';
import { useTemplates } from '../../_workshop/live';
import type { TemplateDetail, TemplateLine } from '../../_workshop/types';
import { TEMPLATES_HREF } from '../menu';
import { type TemplateBody, TemplateForm } from './TemplateForm';

// 템플릿 목록 (작업장 W4a, docs/작업장.md 15.1): 독 › 내 작업 › 작업 › 템플릿. 회고의 제안이 기다리면 줄에 보인다.
// 보관한 템플릿은 아래에 따로 둔다
export function TemplatesPanel() {
  const router = useRouter();
  const templates = useTemplates();
  const projects = useProjects();
  const save = useAction();
  const [making, setMaking] = useState(false);
  const list = templates.data?.templates ?? null;
  const projectName = new Map((projects.data?.items ?? []).map((p) => [p.id, p.name]));

  async function create(body: TemplateBody): Promise<boolean> {
    const { note: _note, ...rest } = body;
    const made = await save.run(
      'create',
      () => api<TemplateDetail>('POST', '/api/templates', rest),
      { done: '템플릿 만듦', reload: templates.reload },
    );
    if (!made?.ok) return false;
    setMaking(false);
    router.push(`${TEMPLATES_HREF}/${made.data.id}`);
    return true;
  }

  const open = list?.filter((t) => t.archivedAt === null) ?? [];
  const archived = list?.filter((t) => t.archivedAt !== null) ?? [];
  const row = (t: TemplateLine) => (
    <li key={t.id} className="list-cell app-row">
      <div className="item-main">
        <b>
          {t.name} <span className="pill">{TEMPLATE_KIND_LABELS[t.kind]}</span>{' '}
          {t.pendingProposals > 0 && <span className="pill">제안 {t.pendingProposals}</span>}
        </b>
        <small>
          {[
            `v${t.lastN}`,
            t.projectId ? projectName.get(t.projectId) : '모든 작업',
            t.latest ? when(t.latest.createdAt) : null,
          ]
            .filter(Boolean)
            .join(' · ')}
        </small>
      </div>
      <div className="row">
        <Link className="ghost" href={`${TEMPLATES_HREF}/${t.id}`}>
          열기
        </Link>
      </div>
    </li>
  );

  return (
    <>
      <header className="page-head">
        <div>
          <h1>템플릿</h1>
          <p>
            {list
              ? `템플릿 ${open.length}개 · 작업마다 세 개까지 골라 써요`
              : '작업이 골라 쓰는 글 · 카드뉴스 · 화면의 틀'}
          </p>
        </div>
        {!making && (
          <button type="button" className="cta small" onClick={() => setMaking(true)}>
            템플릿 만들기
          </button>
        )}
      </header>
      {making && (
        <TemplateForm
          line={null}
          latest={null}
          projects={(projects.data?.items ?? []).filter(
            (p) => p.archivedAt === null && p.kind !== 'app',
          )}
          busy={save.busy !== null}
          problem={save.problem}
          onSubmit={create}
          onClose={() => {
            save.clear();
            setMaking(false);
          }}
        />
      )}
      {templates.error && <p className="error">{templates.error}</p>}
      {list === null ? (
        !templates.error && <p className="label-mono loading">불러오는 중…</p>
      ) : open.length === 0 ? (
        <p className="rows-empty">템플릿 없음</p>
      ) : (
        <ul className="list" aria-label="템플릿">
          {open.map(row)}
        </ul>
      )}
      {archived.length > 0 && (
        <details className="stack">
          <summary className="note">보관한 템플릿 {archived.length}개</summary>
          <ul className="list" aria-label="보관한 템플릿">
            {archived.map(row)}
          </ul>
        </details>
      )}
    </>
  );
}
