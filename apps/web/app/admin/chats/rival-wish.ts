// 같은 일을 맡길 후보 (O4b 2026-12-23, docs/허브.md 5t): 엔진과 모델 둘이나 셋. 같은 짝은 고르지 못한다 (서버 ChatRival과 같은 규칙)

/** POST api/chats · messages의 rivals 한 줄. model이 빈 글이면 그 엔진의 기본, 등급(fast · normal · best)도 된다 */
export type RivalWish = { engine: string; model: string };

export const RIVALS_MIN = 2;
export const RIVALS_MAX = 3;

type EngineTiers = { name: string; tiers: Readonly<Record<string, string>> };

/** 처음 고르기: 지금 엔진의 기본과 다른 엔진의 기본. 엔진이 하나면 그 엔진의 다른 등급 */
export function firstRivals(engines: readonly EngineTiers[], tool: string | null): RivalWish[] {
  const names = engines.map((e) => e.name);
  const mine = tool && names.includes(tool) ? tool : (names[0] ?? 'claude');
  const other = names.find((n) => n !== mine);
  return [
    { engine: mine, model: '' },
    other ? { engine: other, model: '' } : { engine: mine, model: 'fast' },
  ];
}

/** 후보 더하기: 아직 고르지 않은 짝부터 */
export function nextRival(rows: readonly RivalWish[], engines: readonly EngineTiers[]): RivalWish {
  const free = engines
    .flatMap((e) => ['', 'fast', 'normal', 'best'].map((model) => ({ engine: e.name, model })))
    .find((w) => !rows.some((r) => keyOf(r) === keyOf(w)));
  return free ?? { engine: rows[0]?.engine ?? 'claude', model: '' };
}

/** 보낼 수 없는 까닭. 없으면 null */
export function rivalProblem(rows: readonly RivalWish[]): string | null {
  if (rows.length < RIVALS_MIN) return `후보를 ${RIVALS_MIN}개 이상 골라 주세요`;
  return new Set(rows.map(keyOf)).size < rows.length ? '엔진과 모델이 같은 후보가 있어요' : null;
}

const keyOf = (r: RivalWish) => `${r.engine}:${r.model}`;
