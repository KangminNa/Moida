'use client';

import { useMemo, useRef, useState } from 'react';
import { api } from '../../../_lib/client-api';
import { useAction } from '../../../_lib/use-action';
import { when } from '../../../_task/labels';
import { useWorkItemSpecs } from '../../../_task/live';
import { MarkdownText } from '../../../_task/MarkdownText';
import type { WorkItem, WorkItemSpec } from '../../../_task/types';
import { diffCount, lineDiff } from '../../../_workshop/line-diff';
import { WorkItemSpecForm } from './WorkItemSpecForm';

const CONFLICT = '설계서가 그사이 바뀌었어요. 마지막 판을 다시 읽었어요';
const MARKS = { same: ' ', add: '+', del: '−' } as const;
const BY = { owner: '관리자', agent: 'Moda 에이전트' } as const;

/** 앞 판 → 이 판의 줄 차이 */
function SpecDiff({ older, newer }: { older: WorkItemSpec; newer: WorkItemSpec }) {
  const lines = useMemo(() => lineDiff(older.body, newer.body), [older.body, newer.body]);
  const count = diffCount(lines);
  return (
    <section className="stack" aria-label={`${older.revision}판과 ${newer.revision}판 비교`}>
      <small className="note">
        {older.revision}판 → {newer.revision}판 · 더한 줄 {count.add} · 뺀 줄 {count.del}
      </small>
      <ol className="diff-lines">
        {lines.map((line, n) => (
          // biome-ignore lint/suspicious/noArrayIndexKey: 비교 결과는 바뀌지 않는 목록이고 같은 줄이 여러 번 나온다
          <li key={n} className={`diff-${line.kind}`}>
            <span className="diff-mark">{MARKS[line.kind]}</span>
            {line.text || ' '}
          </li>
        ))}
      </ol>
    </section>
  );
}

// 일감의 설계서 (docs/운영.md D29 · 13.3 P8): Moda 에이전트가 쓰는 핵심 설계. 마지막 판을 보이고,
// 판마다 앞 판과의 차이를 펼쳐 보고, 관리자가 고치면 새 판(관리자 판)이 쌓인다
export function WorkItemSpecPanel({ item }: { item: WorkItem }) {
  const specs = useWorkItemSpecs(item.id);
  const save = useAction();
  const [editing, setEditing] = useState(false);
  const [picked, setPicked] = useState<number | null>(null);
  // 응답을 못 받아 다시 눌러도 판 하나만: 성공한 뒤에만 새 요청 id
  const request = useRef<string | null>(null);

  const list = specs.data?.specs ?? [];
  const latest = list[0] ?? null;
  const shown = list.find((s) => s.revision === picked) ?? latest;
  const before = shown ? list.find((s) => s.revision === shown.revision - 1) : undefined;

  async function write(body: string) {
    request.current ??= crypto.randomUUID();
    const reply = await save.run(
      'spec',
      () =>
        api('POST', `/api/work-items/${item.id}/specs`, {
          requestId: request.current,
          body,
          baseRevision: latest?.revision ?? 0,
        }),
      { done: '설계서 새 판', reload: specs.reload, conflict: CONFLICT },
    );
    if (reply?.ok) {
      request.current = null;
      setEditing(false);
      setPicked(null);
    }
  }

  return (
    <section className="stack" aria-label="설계서">
      <div className="row">
        <h4>설계서{latest ? ` · ${latest.revision}판` : ''}</h4>
        {list.length > 1 && (
          <select
            className="input"
            aria-label="판"
            value={shown?.revision ?? ''}
            onChange={(e) => setPicked(Number(e.target.value))}
          >
            {list.map((s) => (
              <option key={s.revision} value={s.revision}>
                {s.revision}판 · {BY[s.by]} · {when(s.createdAt)}
              </option>
            ))}
          </select>
        )}
        {item.closedAt === null && (
          <button type="button" className="ghost" onClick={() => setEditing((v) => !v)}>
            {editing ? '닫기' : latest ? '고치기' : '직접 쓰기'}
          </button>
        )}
      </div>
      {specs.error && <p className="error">{specs.error}</p>}
      {!specs.data && !specs.error && <p className="label-mono loading">불러오는 중…</p>}
      {editing && (
        <WorkItemSpecForm
          key={latest?.revision ?? 0}
          initial={latest?.body ?? ''}
          busy={save.busy !== null}
          saved={save.done === 'spec'}
          problem={save.problem}
          onSubmit={(body) => void write(body)}
        />
      )}
      {specs.data && !shown && (
        <p className="rows-empty">
          설계서가 없어요. 설계 단계에서 Moda 에이전트가 써요 (없으면 개발로 넘어가지 않아요)
        </p>
      )}
      {shown && !editing && (
        <>
          <small className="note">
            {BY[shown.by]}가 씀 · {when(shown.createdAt)}
          </small>
          <MarkdownText text={shown.body} />
          {before && (
            <details>
              <summary className="note">{before.revision}판과 비교</summary>
              <SpecDiff older={before} newer={shown} />
            </details>
          )}
        </>
      )}
    </section>
  );
}
