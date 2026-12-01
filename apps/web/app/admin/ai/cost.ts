// 비용 글자 (2026-12-01 API 키 · 비용 보기). 서버가 USD로 보내고, 화면은 쓴 만큼만 짧게 적는다.

/** $1.23 · 1센트 아래는 $0.0042처럼 유효 숫자 둘, 0은 $0 */
export function usd(value: number): string {
  if (value === 0) return '$0';
  if (value >= 0.01) return `$${value.toFixed(2)}`;
  return `$${value.toPrecision(2)}`;
}

/** 비용 합 하나의 글: API 키는 실제 비용 추정, 구독은 정액이라 참고값. 모르는 실행이 있으면 함께 */
export function costLine(cost: {
  apiKeyUsd: number;
  subscriptionUsd: number;
  unpricedRuns: number;
  runs: number;
}): string {
  const parts = [
    ...(cost.apiKeyUsd > 0 ? [`API 키 ${usd(cost.apiKeyUsd)}`] : []),
    ...(cost.subscriptionUsd > 0 ? [`구독(참고) ${usd(cost.subscriptionUsd)}`] : []),
    ...(cost.unpricedRuns > 0 ? [`가격 모름 ${cost.unpricedRuns}회`] : []),
  ];
  if (parts.length > 0) return parts.join(' · ');
  return cost.runs > 0 ? '$0' : '기록 없음';
}

/** 가격 칸의 글을 USD 값으로. 비었거나 음수 · 수가 아니면 null */
export function priceOf(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const value = Number(trimmed);
  return Number.isFinite(value) && value >= 0 ? value : null;
}
