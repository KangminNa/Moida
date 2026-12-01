'use client';

import { useState } from 'react';
import { api } from '../../_lib/client-api';
import { useAction } from '../../_lib/use-action';
import { useLiveValue } from '../../_lib/use-live';
import { engineLabel } from '../../_task/labels';
import { useEngines } from '../../_task/live';
import type { AiPrices } from '../../_task/types';
import { priceOf, usd } from './cost';

const FIELDS = [
  ['input', '입력'],
  ['output', '출력'],
  ['cacheRead', '캐시 읽기'],
  ['cacheWrite', '캐시 쓰기'],
] as const;

// 가격표 (설정 › AI, 2026-12-01): 엔진 · 모델마다 토큰 100만 개의 USD. 처음엔 비어 있고 관리자가 회사의 가격을 넣는다.
// 모델을 비우면 그 엔진의 모든 모델, 적으면 이름이 그 글자로 시작하는 모델 (예: claude-sonnet). Claude Code는 CLI가 비용을 알려 줘서 가격이 없어도 계산된다
export function PriceTable() {
  const engines = useEngines();
  const prices = useLiveValue('ai-prices', () => api<AiPrices>('GET', '/api/ai/prices'), []);
  const action = useAction();
  const [tool, setTool] = useState('');
  const [model, setModel] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const picked = tool || engines[0]?.name || '';
  const parsed = FIELDS.map(([key]) => priceOf(values[key] ?? ''));
  const ready = picked !== '' && parsed.every((v) => v !== null);

  function save(event: React.FormEvent) {
    event.preventDefault();
    const [input, output, cacheRead, cacheWrite] = parsed;
    void action.run(
      'save',
      () =>
        api('PUT', `/api/ai/prices/${picked}`, {
          model: model.trim(),
          input,
          output,
          cacheRead,
          cacheWrite,
        }),
      { done: '가격 저장됨', reload: prices.reload },
    );
  }

  function remove(row: { tool: string; model: string }) {
    const query = new URLSearchParams({ model: row.model });
    void action.run(
      `remove:${row.tool}:${row.model}`,
      () => api('DELETE', `/api/ai/prices/${row.tool}?${query}`),
      { reload: prices.reload },
    );
  }

  return (
    <section className="panel" aria-label="가격표">
      <h2>가격표</h2>
      <p className="note">
        토큰 100만 개의 USD. 비용 보기에만 써요. 구독 로그인의 비용은 정액 구독의 참고값이에요
      </p>
      {prices.error && <p className="error">{prices.error}</p>}
      {action.problem && <p className="error">{action.problem}</p>}
      {prices.data && prices.data.prices.length > 0 && (
        <ul className="rows">
          {prices.data.prices.map((row) => (
            <li key={`${row.tool}:${row.model}`} className="row">
              <span>
                <b>{engineLabel(engines, row.tool)}</b> {row.model || '모든 모델'}
              </span>
              <span className="mono">
                {usd(row.input)} · {usd(row.output)} · {usd(row.cacheRead)} · {usd(row.cacheWrite)}
              </span>
              <button
                type="button"
                className="ghost small fit"
                disabled={action.busy !== null}
                onClick={() => remove(row)}
              >
                지우기
              </button>
            </li>
          ))}
        </ul>
      )}
      <form className="stack" onSubmit={save}>
        <div className="row">
          <label className="field">
            <span>엔진</span>
            <select className="input" value={picked} onChange={(e) => setTool(e.target.value)}>
              {engines.map((e) => (
                <option key={e.name} value={e.name}>
                  {e.label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>모델 (비우면 모든 모델)</span>
            <input
              className="input"
              value={model}
              maxLength={120}
              onChange={(e) => setModel(e.target.value)}
            />
          </label>
        </div>
        <div className="row">
          {FIELDS.map(([key, label]) => (
            <label key={key} className="field">
              <span>{label} $</span>
              <input
                className="input"
                inputMode="decimal"
                value={values[key] ?? ''}
                onChange={(e) => setValues({ ...values, [key]: e.target.value })}
                required
              />
            </label>
          ))}
        </div>
        <button className="cta small fit" type="submit" disabled={action.busy !== null || !ready}>
          저장
        </button>
      </form>
    </section>
  );
}
