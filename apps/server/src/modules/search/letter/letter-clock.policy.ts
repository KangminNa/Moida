// 구독 메일 · 매일 수집의 시계 (docs/검색.md 13d · 17장, Asia/Seoul = 서머타임 없는 UTC+9).
//   04:00~06:00 매일 칸 수집을 연다 → 07:00 회차를 만든다 (매주는 금요일) → 아직 모으는 칸은 08:00까지 기다린다
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳
export class LetterClock {
  static readonly COLLECT_FROM = 4;
  static readonly COLLECT_UNTIL = 6;
  static readonly ISSUE_AT = 7;
  static readonly WAIT_UNTIL = 8;
  /** 매주 구독의 요일 (금요일, getUTCDay 기준) */
  static readonly WEEKLY_DAY = 5;
  /** 회차에 이미 실은 카드를 다시 싣지 않는 기간 */
  static readonly SEEN_DAYS = 30;
  private static readonly KST_MS = 9 * 3_600_000;

  /** 오늘(Asia/Seoul) 'YYYY-MM-DD' */
  static slot(now: Date): string {
    return LetterClock.local(now).toISOString().slice(0, 10);
  }

  /** 지금(Asia/Seoul)의 시 0~23 */
  static hour(now: Date): number {
    return LetterClock.local(now).getUTCHours();
  }

  /** 매일 칸 수집을 여는 때인가 */
  static collecting(now: Date): boolean {
    const h = LetterClock.hour(now);
    return h >= LetterClock.COLLECT_FROM && h < LetterClock.COLLECT_UNTIL;
  }

  /** 이 때의 회차를 만들 때가 되었나 */
  static due(cadence: 'daily' | 'weekly', now: Date): boolean {
    if (LetterClock.hour(now) < LetterClock.ISSUE_AT) return false;
    return cadence === 'daily' || LetterClock.local(now).getUTCDay() === LetterClock.WEEKLY_DAY;
  }

  /** 아직 모으는 칸을 기다릴 때인가 */
  static waiting(now: Date): boolean {
    return LetterClock.hour(now) < LetterClock.WAIT_UNTIL;
  }

  /** 지난 회차를 보는 첫날 */
  static seenSince(now: Date): Date {
    return new Date(now.getTime() - LetterClock.SEEN_DAYS * 86_400_000);
  }

  private static local(now: Date): Date {
    return new Date(now.getTime() + LetterClock.KST_MS);
  }
}
