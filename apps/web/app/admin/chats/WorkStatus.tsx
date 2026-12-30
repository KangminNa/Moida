'use client';

import Link from 'next/link';
import type { Hub } from '../../_hub/types';
import { engineLabel, WINDOW_LABELS } from '../../_task/labels';
import { useEngines, usePlanWindows } from '../../_task/live';
import { AI_HREF, APPROVALS_HREF, HUBS_HREF } from '../menu';

/** 이만큼 쓰면 막대를 상태 색으로 */
const NEAR_FULL = 90;
/** 작업 화면의 키 */
const KEYS: readonly (readonly [string, string])[] = [
  ['⌘K', '작업 · 컴퓨터 고르기'],
  ['Alt N', '새 작업'],
  ['Alt ↑ ↓', '앞뒤 작업'],
  ['Alt B', '진행판'],
  ['⌘\\', '나란히 보기'],
  ['⌘J', '오른쪽 칸 접기'],
  ['⌘1~5', '오른쪽 칸의 탭'],
  ['/', '명령'],
];

// 작업 화면의 아래 상태 줄 (O1 2026-12-22): 구독 사용량(창마다) · 기다리는 승인 · 켜진 컴퓨터 · 키 목록
export function WorkStatus({
  hubs,
  waiting,
  running,
}: {
  hubs: readonly Hub[];
  waiting: number;
  /** 일하는 중인 작업 수 */
  running: number;
}) {
  const engines = useEngines();
  const plan = usePlanWindows().filter((w) => w.percent !== null);
  const on = hubs.filter((h) => h.online).length;
  return (
    <footer className="work-status">
      {plan.map((w) => {
        const percent = w.percent ?? 0;
        const name = `${engineLabel(engines, w.tool)} ${WINDOW_LABELS[w.window] ?? w.window}`;
        return (
          <Link key={`${w.tool}:${w.window}`} href={AI_HREF} title={`${name} 구독 사용량`}>
            {name}
            <span className="work-meter" aria-hidden="true">
              <i
                className={percent >= NEAR_FULL ? 'full' : undefined}
                style={{ width: `${Math.min(100, percent)}%` }}
              />
            </span>
            {percent}%
          </Link>
        );
      })}
      <span className="work-status-end">
        {running > 0 && <span>일하는 중 {running}</span>}
        {waiting > 0 && (
          <Link className="work-ask" href={APPROVALS_HREF}>
            승인 {waiting}
          </Link>
        )}
        {hubs.length > 0 && (
          <Link href={HUBS_HREF}>
            컴퓨터 {on}/{hubs.length}대 켜짐
          </Link>
        )}
        <details className="work-keys">
          <summary>단축키</summary>
          <dl>
            {KEYS.map(([k, what]) => (
              <div key={k}>
                <dt>
                  <kbd>{k}</kbd>
                </dt>
                <dd>{what}</dd>
              </div>
            ))}
          </dl>
        </details>
      </span>
    </footer>
  );
}

/** 폰에서 한 번에 보이는 칸 */
export type WorkView = 'rail' | 'main' | 'pc';

const VIEWS: readonly [WorkView, string][] = [
  ['rail', '목록'],
  ['main', '작업'],
  ['pc', '상태'],
];

// 폰의 아래 칸 바꾸기 (상태 줄 대신)
export function WorkSwitch({ view, onView }: { view: WorkView; onView: (view: WorkView) => void }) {
  return (
    <nav className="work-switch" aria-label="칸 바꾸기">
      {VIEWS.map(([key, name]) => (
        <button
          key={key}
          type="button"
          className={view === key ? 'on' : undefined}
          aria-current={view === key ? 'true' : undefined}
          onClick={() => onView(key)}
        >
          {name}
        </button>
      ))}
    </nav>
  );
}
