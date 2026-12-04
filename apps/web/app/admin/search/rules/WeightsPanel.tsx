'use client';

import { useState } from 'react';
import { api } from '../../../_lib/client-api';
import { useAction } from '../../../_lib/use-action';
import { useWeights } from '../../../_search/live';
import { when } from '../../../_task/labels';

/** 가중치 칸 → 화면 이름 (서버 Weights.KEYS) */
const WEIGHT_NAMES: Record<string, string> = {
  title: '제목',
  line: '한 줄',
  facts: '사실',
  category: '카테고리',
  region: '지역',
  date: '날짜',
  fresh: '새로움',
  half_life_days: '새로움 반감기(일)',
};

// 가중치 판: 지금 값을 고쳐 새 판으로 쌓는다 (판은 지우지 않는다). 판이 바뀌면 같은 질문의 모집단도 새로 정해진다
export function WeightsPanel() {
  const weights = useWeights();
  const action = useAction();
  const [edit, setEdit] = useState<Record<string, string> | null>(null);
  const current = weights.data?.current;
  const shown =
    edit ??
    Object.fromEntries(Object.entries(current?.values ?? {}).map(([k, v]) => [k, String(v)]));

  function save() {
    const values = Object.fromEntries(Object.entries(shown).map(([k, v]) => [k, Number(v)]));
    void action.run(
      'weights',
      () => api('POST', '/api/search/weights', { values, requestId: crypto.randomUUID() }),
      {
        done: '새 판 쌓음',
        reload: async () => {
          setEdit(null);
          await weights.reload();
        },
      },
    );
  }

  return (
    <section className="panel" aria-labelledby="weights">
      <div className="sec-title flat">
        <h2 id="weights">점수 가중치{current ? ` · 판 ${current.seq}` : ''}</h2>
      </div>
      {(weights.error ?? action.problem) && (
        <p className="error">{weights.error ?? action.problem}</p>
      )}
      {current === undefined ? (
        !weights.error && <p className="label-mono loading">불러오는 중…</p>
      ) : (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <div className="row">
            {Object.keys(shown).map((key) => (
              <label key={key} className="field">
                <span>{WEIGHT_NAMES[key] ?? key}</span>
                <input
                  type="number"
                  min={key === 'half_life_days' ? 1 : 0}
                  max={100}
                  step="any"
                  value={shown[key]}
                  onChange={(e) => setEdit({ ...shown, [key]: e.target.value })}
                />
              </label>
            ))}
          </div>
          <button type="submit" disabled={action.busy !== null || edit === null}>
            새 판으로 쌓기
          </button>
        </form>
      )}
      {(weights.data?.items.length ?? 0) > 0 && (
        <ul className="list" aria-label="가중치 판">
          {weights.data?.items.map((w) => (
            <li key={w.id} className="item">
              <div className="item-main">
                <b>판 {w.seq}</b>
                <small>
                  {Object.entries(w.values)
                    .map(([k, v]) => `${WEIGHT_NAMES[k] ?? k} ${v}`)
                    .join(' · ')}{' '}
                  · {w.createdBy === 'owner' ? '직접' : 'AI'} · {when(w.createdAt)}
                </small>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
