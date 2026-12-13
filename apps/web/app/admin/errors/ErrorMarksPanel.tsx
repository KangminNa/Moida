'use client';

import { useState } from 'react';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { useLiveValue } from '../../_lib/use-live';
import type { ErrorMark, ErrorMarkList } from '../../_platform/types';
import { when } from '../../_task/labels';

const STATUS_LABEL: Readonly<Record<ErrorMark['status'], string>> = {
  open: '열림',
  fixing: '고치는 중',
  fixed: '고침',
  ignored: '우리 탓 아님',
};
const SOURCE_LABEL: Readonly<Record<ErrorMark['source'], string>> = {
  http: 'REST',
  mcp: 'MCP',
  event: '이벤트',
  task: '일',
};
const FILTERS = [
  ['', '열림 · 고치는 중'],
  ['fixed', '고침'],
  ['ignored', '우리 탓 아님'],
  ['all', '모두'],
] as const;

// 서버가 모은 오류 (같은 오류는 한 줄에 센다). 고치기를 켠 프로젝트가 있으면 Moda가 하나씩 PR로 고치고 "고치는 중"으로 적는다.
// 배포 뒤 하루 조용하면 고침으로 닫히고, 다시 나면 열려 Moda에게 다시 간다. 목록만의 신호가 없어 새로 읽기로 본다
export function ErrorMarksPanel() {
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>('');
  const list = useLiveValue(
    `error-marks:${filter}`,
    () => api<ErrorMarkList>('GET', `/api/error-marks${filter ? `?status=${filter}` : ''}`),
    null,
  );
  const action = useAction();
  const items = list.data?.items;

  const settle = (m: ErrorMark, state: ErrorMark['status']) => {
    const note =
      state === 'ignored' ? window.prompt('우리 탓이 아닌 까닭 한 줄', m.note || '')?.trim() : '';
    if (note === undefined || (state === 'ignored' && !note)) return;
    return action.run(
      `${m.id}:${state}`,
      () => api('POST', `/api/error-marks/${m.id}/settle`, { state, ...(note ? { note } : {}) }),
      { done: `${STATUS_LABEL[state]}으로`, reload: list.reload },
    );
  };

  return (
    <>
      <header className="page-head">
        <h1>오류</h1>
        <button type="button" className="ghost small" onClick={() => void list.reload()}>
          새로 읽기
        </button>
      </header>
      <p className="note">
        서버가 모은 오류. 비밀값 · 개인정보 · id는 지운 글이에요. 프로젝트 설정에서 고치기를 켜면
        Moda가 하나씩 PR로 고쳐요 (머지 · 배포는 직접).
      </p>
      <div className="row">
        {FILTERS.map(([value, label]) => (
          <button
            key={value}
            type="button"
            className="chip"
            aria-pressed={filter === value}
            onClick={() => setFilter(value)}
          >
            {label}
          </button>
        ))}
      </div>
      {list.error && <p className="error">{list.error}</p>}
      {action.problem && <p className="error">{action.problem}</p>}
      {!items ? (
        !list.error && <p className="label-mono loading">불러오는 중…</p>
      ) : items.length === 0 ? (
        <p className="rows-empty">모인 오류 없음</p>
      ) : (
        <ul className="list">
          {items.map((m) => (
            <li key={m.id} className="list-cell">
              <div className="item-main">
                <b>
                  {SOURCE_LABEL[m.source]} · {m.place}
                </b>
                <small>{m.message || m.code}</small>
                <small className="label-mono">
                  {STATUS_LABEL[m.status]} · {m.count}번{m.round > 1 && ` · ${m.round}회차`}
                  {m.note && ` · ${m.note}`}
                </small>
              </div>
              <div className="row">
                <time className="label-mono" dateTime={m.lastAt}>
                  {when(m.lastAt)}
                </time>
                {(m.status === 'open' || m.status === 'fixing') && (
                  <button
                    type="button"
                    className="ghost small"
                    disabled={action.busy !== null}
                    onClick={() => void settle(m, 'ignored')}
                  >
                    우리 탓 아님
                  </button>
                )}
                {m.status !== 'open' && (
                  <button
                    type="button"
                    className="ghost small"
                    disabled={action.busy !== null}
                    onClick={() => void settle(m, 'open')}
                  >
                    다시 열기
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
