import { type Cell, cells, MODA, MODA_SHADE } from '../_ui/moda-pixels';

// 기본 탭 아이콘: 사이트 로고를 올리지 않았을 때 브라우저 탭에 보이는 Moda 얼굴 "O.D" (2026-12-07, 픽셀 한 몸은 2026-12-28).
// 탭은 16px이라 _ui/ModaFace의 20칸을 줄이면 번진다. 같은 얼굴을 16칸으로 다시 그렸다. 앱 아이콘의 작은 크기도 같은 그림이다.
// 정적 파일(public/)이 아니라 경로로 낸다 (sw.js와 같은 까닭: 운영 이미지는 .next만 옮긴다).
export const dynamic = 'force-static';

const draw = (of: readonly Cell[], fill: string) =>
  `<g fill="${fill}">${of.map(([x, y, w, h]) => `<rect x="${x}" y="${y}" width="${w}" height="${h}"/>`).join('')}</g>`;

const FACE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" shape-rendering="crispEdges">
${draw(
  [
    [2, 2, 12, 12],
    [1, 3, 14, 10],
    [0, 4, 16, 8],
  ],
  MODA,
)}
${draw(
  [
    [1, 12, 14, 1],
    [2, 13, 12, 1],
  ],
  MODA_SHADE,
)}
${draw(
  [
    ...cells(3, 5, ['.#.', '###', '###', '.#.']),
    ...cells(10, 5, ['##.', '###', '###', '##.']),
    [7, 9, 2, 1],
  ],
  '#ffffff',
)}
</svg>
`;

export function GET() {
  return new Response(FACE, {
    headers: {
      'content-type': 'image/svg+xml; charset=utf-8',
      'cache-control': 'public, max-age=86400',
    },
  });
}
