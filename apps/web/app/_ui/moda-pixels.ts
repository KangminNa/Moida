// Moda 얼굴 "O.D"의 픽셀 그림 (2026-12-28, 1안 "한 몸"): 둥근 몸 하나에 O와 D 모양의 눈, 가운데 점은 입.
// ModaFace와 탭 아이콘(moida.svg)이 함께 쓴다. 앱의 온몸 그림은 apps/hub/app/od-pixel.js

/** 칸 하나: x · y · 폭 · 높이 */
export type Cell = readonly [x: number, y: number, w: number, h: number];

/** 글자 그림을 칸으로: 이어진 '#'은 네모 하나로 */
export function cells(x: number, y: number, rows: readonly string[]): Cell[] {
  return rows.flatMap((row, j) =>
    [...row.matchAll(/#+/g)].map((m): Cell => [x + m.index, y + j, m[0].length, 1]),
  );
}

/** 모서리를 둥글린 몸 20×14칸. 아래 두 줄(shade)만 그늘 */
export const BODY: readonly Cell[] = [
  [3, 0, 14, 14],
  [1, 1, 18, 12],
  [0, 3, 20, 9],
];
export const SHADE: readonly Cell[] = [
  [1, 12, 18, 1],
  [3, 13, 14, 1],
];
export const FEET: readonly Cell[] = [
  [3, 14, 4, 2],
  [13, 14, 4, 2],
];
/** O와 D 모양의 눈, 점 하나가 입 */
export const EYES: readonly Cell[] = [
  ...cells(3, 4, ['.##.', '####', '####', '####', '.##.']),
  ...cells(13, 4, ['###.', '####', '####', '####', '###.']),
];
export const MOUTH: Cell = [9, 8, 2, 2];

/** 머리 위의 표시: 답을 기다림 · 막힘 */
export const ASK = cells(8, 0, ['###.', '..##', '.##.', '....', '.##.']);
export const STUCK = cells(9, 0, ['##', '##', '##', '..', '##']);

/** 몸의 색. 어느 바탕에서나 같아서 테마를 타지 않는다 (globals.css의 --moda · --moda-shade와 같은 값) */
export const MODA = '#5c68e6';
export const MODA_SHADE = '#4a56d6';
