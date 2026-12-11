import { ExternalFailure } from '../../platform';

// read_url이 열지 못한 까닭을 종류로 나눠 AI가 다음에 할 일을 알게 한다 (2026-12-11, Agent Reach의 오류 코드에서 가져옴).
// 규칙: 되풀이해도 나아지지 않는 실패(없음 · 막힘 · 속도 제한)는 "같은 주소를 다시 열지 말라"를 함께 적는다.
// 막혔다는 것만으로 로그인이 필요하다고 하지 않는다 (봇 막기일 수도 있다).
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳
export class WebFailure {
  /** 2xx · 3xx가 아닌 응답 → 던질 오류. retryAfter는 Retry-After 머리글(초)이 있을 때만 */
  static ofStatus(status: number, retryAfter?: string | string[]): ExternalFailure {
    if (status === 404 || status === 410)
      return new ExternalFailure(
        `없는 페이지예요 (HTTP ${status}). 주소를 다시 확인해요: 같은 주소를 다시 열지 않아요`,
      );
    if (status === 429) {
      const wait = WebFailure.seconds(retryAfter);
      return new ExternalFailure(
        `사이트가 요청을 제한했어요 (HTTP 429${wait ? `, ${wait}초 뒤` : ''}). 이 사이트를 되풀이 열지 말고 다른 출처를 써요`,
      );
    }
    if (status === 401 || status === 403)
      return new ExternalFailure(
        `사이트가 막았어요 (HTTP ${status}). 로그인이 필요한지는 이것만으로 알 수 없어요: browser_read로 그린 화면을 한 번 읽고, 그래도 막히면 다른 출처를 써요`,
      );
    if (status >= 500)
      return new ExternalFailure(
        `사이트가 지금 답하지 못해요 (HTTP ${status}). 되풀이 열지 말고 다른 출처를 써요`,
      );
    return new ExternalFailure(`열지 못했어요 (HTTP ${status})`);
  }

  /** Retry-After의 초. 날짜 형식이거나 없으면 null */
  private static seconds(value?: string | string[]): number | null {
    const text = Array.isArray(value) ? value[0] : value;
    if (!text || !/^\d{1,6}$/.test(text.trim())) return null;
    return Number(text.trim());
  }
}
