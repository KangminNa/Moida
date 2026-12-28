/** 일 하나에 걸린 시간 (ms). 러너의 live 줄에 실려 온다 (apps/runner Spent, docs/허브.md 5e장) */
export interface Spent {
  readonly ready?: number;
  readonly moda?: number;
  readonly screen?: number;
  readonly hands?: number;
  readonly person?: number;
}

const LABELS: readonly (readonly [keyof Spent, string])[] = [
  ['ready', '준비'],
  ['moda', 'Moda 생각'],
  ['screen', '화면 생각'],
  ['hands', '동작'],
  ['person', '확인 기다림'],
];

export function readSpent(raw: unknown): Spent | null {
  if (!raw || typeof raw !== 'object') return null;
  const got = raw as Record<string, unknown>;
  const parts = LABELS.map(([key]) => [key, got[key]] as const).filter(
    ([, ms]) => typeof ms === 'number' && Number.isFinite(ms) && ms >= 0,
  );
  return parts.length === 0 ? null : (Object.fromEntries(parts) as Spent);
}

export function addSpent(a: Spent | null, b: Spent): Spent {
  return Object.fromEntries(LABELS.map(([key]) => [key, (a?.[key] ?? 0) + (b[key] ?? 0)]));
}

/** Moda가 일한 시간에서 그 사이 이 컴퓨터가 한 일(pc_*)을 떼어 낸다 */
export function splitSpent(spent: Spent, pc: Spent): Spent {
  const used = (pc.screen ?? 0) + (pc.hands ?? 0) + (pc.person ?? 0);
  return addSpent({ ...spent, moda: Math.max(0, (spent.moda ?? 0) - used) }, pc);
}

/** 화면의 한 줄: "8초 · 준비 3초 · 화면 생각 4초 · 동작 1초". 1초가 안 되는 것은 뺀다 */
export function spentLine(spent: Spent | null): string | null {
  if (!spent) return null;
  const total = LABELS.reduce((sum, [key]) => sum + (spent[key] ?? 0), 0);
  if (total < 1000) return null;
  const parts = LABELS.filter(([key]) => (spent[key] ?? 0) >= 1000).map(
    ([key, label]) => `${label} ${time(spent[key] ?? 0)}`,
  );
  return [time(total), ...parts].join(' · ');
}

function time(ms: number): string {
  const s = Math.round(ms / 1000);
  return s < 60 ? `${s}초` : `${Math.floor(s / 60)}분 ${s % 60}초`;
}
