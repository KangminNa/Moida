// Moda 에이전트의 얼굴 "O.D" (2026-12-07, 2026-12-28에 테두리 없는 픽셀 한 몸으로): 메인 캐릭터이고 대화 · 독 · 탭 아이콘에 쓴다.
// 몸의 색은 globals.css의 --moda · --moda-shade, 표시의 색은 --ask · --danger.
// 상태: 쉬는 중 · 일하는 중(내려다보고 입이 움직인다, .moda-face.work) · 승인 기다림(물음표) · 막힘(느낌표)
// 20칸짜리 그림이라 크기는 20의 배수로 쓴다 (칸이 화면점에 맞아 번지지 않는다)
import { ASK, BODY, type Cell, EYES, FEET, MOUTH, SHADE, STUCK } from './moda-pixels';

/** 얼굴의 상태: 대화 회차 · 독이 정한다 */
export type ModaMood = 'idle' | 'work' | 'wait' | 'fail';

const MOOD_LABEL: Record<ModaMood, string> = {
  idle: 'Moda',
  work: 'Moda · 일하는 중',
  wait: 'Moda · 승인 기다림',
  fail: 'Moda · 막힘',
};

/** 눈과 입이 보는 쪽 (칸) */
const LOOK: Record<ModaMood, number> = { idle: 0, work: 1, wait: -1, fail: 1 };

function Cells({ of }: { of: readonly Cell[] }) {
  return of.map(([x, y, w, h]) => <rect key={`${x}-${y}`} x={x} y={y} width={w} height={h} />);
}

export function ModaFace({
  size = 20,
  mood = 'idle',
  feet = false,
}: {
  size?: 20 | 40 | 60 | 80 | 100 | 240;
  mood?: ModaMood;
  /** 발까지 그릴지 (소개 화면의 큰 그림) */
  feet?: boolean;
}) {
  const sign = mood === 'wait' ? ASK : mood === 'fail' ? STUCK : null;
  return (
    <svg
      className={`moda-face ${mood}`}
      width={size}
      height={size}
      viewBox="0 0 20 20"
      shapeRendering="crispEdges"
      role="img"
      aria-label={MOOD_LABEL[mood]}
    >
      {sign && (
        <g fill={mood === 'wait' ? 'var(--ask)' : 'var(--danger)'}>
          <Cells of={sign} />
        </g>
      )}
      <g transform={`translate(0 ${sign ? 6 : 3})`}>
        <g fill="var(--moda)">
          <Cells of={BODY} />
        </g>
        <g fill="var(--moda-shade)">
          <Cells of={feet ? [...SHADE, ...FEET] : SHADE} />
        </g>
        <g fill="#fff" transform={`translate(0 ${LOOK[mood]})`}>
          <Cells of={EYES} />
          <g className="moda-dot">
            <Cells of={[MOUTH]} />
          </g>
        </g>
      </g>
    </svg>
  );
}
