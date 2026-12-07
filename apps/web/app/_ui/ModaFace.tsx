// Moda 에이전트의 얼굴 "O.D" (2026-12-07, 기획서 결정): Moida의 O와 D 사이에 점 하나. 메인 캐릭터이고 대화 · 독 · 탭 아이콘에 쓴다.
// 색은 globals.css의 토큰만: 글자 --accent-ink, 점 --accent, 바탕 --accent-soft. 막히면 점이 --danger.
// 상태는 점이 말한다: 쉬는 중(점) · 일하는 중(점이 뛴다, .moda-face.work) · 승인 기다림(빈 원) · 막힘(빨간 점)

/** 얼굴의 상태: 대화 회차 · 독이 정한다 */
export type ModaMood = 'idle' | 'work' | 'wait' | 'fail';

const MOOD_LABEL: Record<ModaMood, string> = {
  idle: 'Moda',
  work: 'Moda · 일하는 중',
  wait: 'Moda · 승인 기다림',
  fail: 'Moda · 막힘',
};

export function ModaFace({
  size = 28,
  mood = 'idle',
  plate = true,
}: {
  size?: number;
  mood?: ModaMood;
  /** 둥근 바탕을 깔지 (아바타). 독처럼 글자만 둘 때는 false */
  plate?: boolean;
}) {
  return (
    <svg
      className={`moda-face ${mood}`}
      width={size}
      height={size}
      viewBox="0 0 64 64"
      role="img"
      aria-label={MOOD_LABEL[mood]}
    >
      {plate && <rect width="64" height="64" rx="18" fill="var(--accent-soft)" />}
      <circle cx="18" cy="32" r="9" fill="none" stroke="var(--accent-ink)" strokeWidth="4" />
      <path
        d="M38 23h4a9 9 0 0 1 0 18h-4z"
        fill="none"
        stroke="var(--accent-ink)"
        strokeWidth="4"
        strokeLinejoin="round"
      />
      {mood === 'wait' ? (
        <circle
          className="moda-dot"
          cx="30"
          cy="38"
          r="3"
          fill="none"
          stroke="var(--accent)"
          strokeWidth="2"
        />
      ) : (
        <circle
          className="moda-dot"
          cx="30"
          cy="38"
          r="2.8"
          fill={mood === 'fail' ? 'var(--danger)' : 'var(--accent)'}
        />
      )}
    </svg>
  );
}
