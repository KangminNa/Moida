'use client';

import { TIER_LABELS, TIER_ORDER, WINDOW_LABELS } from '../../_task/labels';
import { useEngines, usePlanWindows } from '../../_task/live';
import { Icon } from '../../_ui/Icon';
import { CheckCommandPanel, type CheckPlace } from './CheckCommandPanel';
import { firstRivals, nextRival, RIVALS_MAX, RIVALS_MIN, type RivalWish } from './rival-wish';
import './rivals.css';

/** 입력 상자의 스위치 (O4b): 켜면 위에 후보를 고르는 칸이 열린다 */
export function RivalToggle({
  rows,
  tool,
  onChange,
}: {
  rows: readonly RivalWish[] | null;
  /** 지금 Moda의 엔진 */
  tool: string | null;
  onChange: (rows: RivalWish[] | null) => void;
}) {
  const engines = useEngines();
  return (
    <button
      type="button"
      className="pick"
      aria-pressed={rows !== null}
      title="같은 일을 여럿에게 맡기고 하나를 골라요"
      disabled={engines.length === 0}
      onClick={() => onChange(rows ? null : firstRivals(engines, tool))}
    >
      {rows ? `후보 ${rows.length}개` : '여럿에게'}
    </button>
  );
}

/** 컴퓨터와 폴더를 다 알 때만 */
export function checkPlace(
  hubId: string | null,
  dir: string | null,
  projectId: string | null = null,
): CheckPlace | null {
  return hubId && dir ? { hubId, dir, projectId } : null;
}

// 같은 일을 맡길 후보 고르기 (O4b 2026-12-23, docs/허브.md 5t): 후보마다 엔진 · 모델과 그 구독의 남은 양.
// 후보 수만큼 구독을 쓰므로 보내기 전에 보인다
export function RivalPick({
  rows,
  place,
  onChange,
}: {
  rows: readonly RivalWish[];
  /** 일할 원본 폴더: 후보마다 돌릴 테스트 명령을 여기에 정한다 (O4c) */
  place: CheckPlace | null;
  onChange: (rows: RivalWish[] | null) => void;
}) {
  const engines = useEngines();
  const plan = usePlanWindows();
  const set = (at: number, row: RivalWish) => onChange(rows.map((r, i) => (i === at ? row : r)));
  return (
    <section className="rival-pick" aria-label="같은 일을 맡길 후보">
      <p className="note">
        같은 지시를 후보마다 자기 사본에서 따로 해요. 끝나면 견줘 보고 하나만 합쳐요. 구독은 후보
        수만큼 써요
      </p>
      {rows.map((row, i) => {
        const engine = engines.find((e) => e.name === row.engine);
        const left = plan.filter((w) => w.tool === row.engine && w.percent !== null);
        return (
          // biome-ignore lint/suspicious/noArrayIndexKey: 후보는 차례로만 가린다 (같은 짝이 잠깐 둘일 수 있다)
          <div key={i} className="rival-row">
            <select
              className="pick"
              aria-label={`후보 ${i + 1}의 엔진`}
              value={row.engine}
              onChange={(e) => set(i, { engine: e.target.value, model: '' })}
            >
              {engines.map((e) => (
                <option key={e.name} value={e.name}>
                  {e.label}
                </option>
              ))}
            </select>
            <select
              className="pick"
              aria-label={`후보 ${i + 1}의 모델`}
              value={row.model}
              onChange={(e) => set(i, { ...row, model: e.target.value })}
            >
              <option value="">모델 기본</option>
              {TIER_ORDER.map((t) => (
                <option key={t} value={t}>
                  {TIER_LABELS[t]}
                </option>
              ))}
              {engine?.models
                ?.filter((m) => m.value !== '')
                .map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
            </select>
            <small className="rival-left">
              {left.length > 0
                ? left
                    .map(
                      (w) =>
                        `${WINDOW_LABELS[w.window] ?? w.window} ${Math.max(0, 100 - (w.percent ?? 0))}% 남음`,
                    )
                    .join(' · ')
                : '남은 양 모름'}
            </small>
            {rows.length > RIVALS_MIN && (
              <button
                type="button"
                className="ghost small"
                aria-label={`후보 ${i + 1} 빼기`}
                onClick={() => onChange(rows.filter((_, at) => at !== i))}
              >
                <Icon name="x" />
              </button>
            )}
          </div>
        );
      })}
      {place && <CheckCommandPanel key={`${place.hubId}:${place.dir}`} place={place} />}
      <div className="row">
        {rows.length < RIVALS_MAX && (
          <button
            type="button"
            className="ghost small"
            onClick={() => onChange([...rows, nextRival(rows, engines)])}
          >
            후보 더하기
          </button>
        )}
        <button type="button" className="ghost small" onClick={() => onChange(null)}>
          하나에게만 맡기기
        </button>
      </div>
    </section>
  );
}
