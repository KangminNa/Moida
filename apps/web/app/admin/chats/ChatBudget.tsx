/** 일하는 중인 요청이 쓴 예산 (2026-12-08): 시간 · API 키 토큰 · 실행 가운데 가장 많이 쓴 칸의 몫. 일하지 않으면 그리지 않는다 */
export function ChatBudget({ percent }: { percent: number | null }) {
  if (percent === null) return null;
  return (
    <small
      className="chat-tokens"
      title="이 요청이 쓴 예산 (시간 · API 키 토큰 · 실행 가운데 가장 많이 쓴 칸). 넘으면 멈추고 가장 나은 회차로 정리해요"
    >
      예산 {percent}%
    </small>
  );
}
