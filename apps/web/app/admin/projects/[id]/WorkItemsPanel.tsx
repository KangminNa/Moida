'use client';

import { useRef, useState } from 'react';
import { api } from '../../../_lib/client-api';
import { useAction } from '../../../_lib/use-action';
import {
  WORK_ITEM_KIND_LABELS,
  WORK_ITEM_STAGE_LABELS,
  WORK_ITEM_STATUS_LABELS,
  when,
} from '../../../_task/labels';
import { useWorkItems } from '../../../_task/live';
import type { WorkItem } from '../../../_task/types';
import { type WorkItemDraft, WorkItemForm } from './WorkItemForm';
import { WorkItemSpecPanel } from './WorkItemSpecPanel';

const CONFLICT = '이미 바뀐 일감이에요. 최신 내용을 다시 읽었어요';
/** 묶어 보이는 차례: 열린 것 먼저 */
const GROUPS = ['active', 'review', 'waiting', 'done', 'dropped'];
const ALL_STAGES = Object.keys(WORK_ITEM_STAGE_LABELS);

/** 단계 흐름: 정한 단계(없으면 일곱 단계 모두) 가운데 지금 단계를 칠한 칩 */
function StageChips({ item }: { item: WorkItem }) {
  const plan = item.stages.length === 0 ? ALL_STAGES : item.stages;
  return (
    <span className="chips" title="단계">
      {plan.map((s) => (
        <span key={s} className="chip" aria-current={s === item.stage ? 'true' : undefined}>
          {WORK_ITEM_STAGE_LABELS[s] ?? s}
        </span>
      ))}
    </span>
  );
}

// 프로젝트의 일감 (docs/운영.md 13.3 P3): 상태별로 묶어 보이고, 관리자가 더하고 상태 · 단계를 바꾼다.
// 에이전트는 work_item_advance로 단계를 하나씩 넘기고, 배포 단계는 관리자 승인 뒤에 된다
export function WorkItemsPanel({ projectId }: { projectId: string }) {
  const items = useWorkItems(projectId);
  const create = useAction();
  const change = useAction();
  const [adding, setAdding] = useState(false);
  /** 설계서를 펼친 일감 하나 */
  const [specOf, setSpecOf] = useState<string | null>(null);
  // 응답을 못 받아 다시 눌러도 하나만 생기게: 성공한 뒤에만 새 요청 id
  const createRequest = useRef<string | null>(null);

  async function add(draft: WorkItemDraft) {
    createRequest.current ??= crypto.randomUUID();
    const requestId = createRequest.current;
    const reply = await create.run(
      'create',
      () => api('POST', `/api/projects/${projectId}/work-items`, { ...draft, requestId }),
      { done: '일감 추가', reload: items.reload },
    );
    if (reply?.ok) {
      createRequest.current = null;
      setAdding(false);
    }
  }

  function move(item: WorkItem, body: { status?: string; stage?: string | null }) {
    void change.run(
      `move:${item.id}`,
      () => api('PATCH', `/api/work-items/${item.id}`, { ...body, version: item.version }),
      { done: '일감 저장', reload: items.reload, conflict: CONFLICT },
    );
  }

  const list = items.data?.items ?? [];
  return (
    <section className="panel stack" aria-label="일감">
      <div className="row">
        <h2>일감</h2>
        <button type="button" className="ghost" onClick={() => setAdding((v) => !v)}>
          {adding ? '닫기' : '일감 추가'}
        </button>
      </div>
      {adding && (
        <WorkItemForm
          busy={create.busy !== null}
          problem={create.problem}
          onSubmit={(draft) => void add(draft)}
        />
      )}
      {(items.error ?? change.problem) && <p className="error">{items.error ?? change.problem}</p>}
      {!items.data && !items.error && <p className="label-mono loading">불러오는 중…</p>}
      {items.data && list.length === 0 && (
        <p className="rows-empty">
          일감이 없어요. 기능 · 버그 · 디자인 일을 더하면 대화에서 맡길 수 있어요
        </p>
      )}
      {GROUPS.map((status) => {
        const group = list.filter((i) => i.status === status);
        if (group.length === 0) return null;
        return (
          <div key={status} className="stack">
            <h3 className="label-mono">
              {WORK_ITEM_STATUS_LABELS[status]} · {group.length}
            </h3>
            <ul className="list">
              {group.map((item) => (
                <li key={item.id} className="stack">
                  <div className="row">
                    <strong>{item.title}</strong>
                    <span className="label-mono">
                      {[
                        WORK_ITEM_KIND_LABELS[item.kind] ?? item.kind,
                        item.openTasks > 0 ? `도는 일 ${item.openTasks}` : `일 ${item.tasks}`,
                        `고침 ${when(item.updatedAt)}`,
                      ].join(' · ')}
                    </span>
                  </div>
                  <StageChips item={item} />
                  {item.doneWhen.length > 0 && (
                    <ul className="note">
                      {item.doneWhen.map((d) => (
                        <li key={d}>{d}</li>
                      ))}
                    </ul>
                  )}
                  <div className="row">
                    <select
                      className="input"
                      aria-label="상태"
                      value={item.status}
                      disabled={change.busy !== null}
                      onChange={(e) => move(item, { status: e.target.value })}
                    >
                      {GROUPS.map((s) => (
                        <option key={s} value={s}>
                          {WORK_ITEM_STATUS_LABELS[s]}
                        </option>
                      ))}
                    </select>
                    <select
                      className="input"
                      aria-label="단계"
                      value={item.stage ?? ''}
                      disabled={change.busy !== null || item.closedAt !== null}
                      onChange={(e) => move(item, { stage: e.target.value || null })}
                    >
                      <option value="">시작 전</option>
                      {(item.stages.length === 0 ? ALL_STAGES : item.stages).map((s) => (
                        <option key={s} value={s}>
                          {WORK_ITEM_STAGE_LABELS[s] ?? s}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="ghost"
                      aria-expanded={specOf === item.id}
                      onClick={() => setSpecOf((v) => (v === item.id ? null : item.id))}
                    >
                      {item.specRevision > 0 ? `설계서 ${item.specRevision}판` : '설계서 없음'}
                    </button>
                    {item.issueUrl && (
                      <a
                        className="ghost"
                        href={item.issueUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        이슈
                      </a>
                    )}
                  </div>
                  {specOf === item.id && <WorkItemSpecPanel item={item} />}
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  );
}
