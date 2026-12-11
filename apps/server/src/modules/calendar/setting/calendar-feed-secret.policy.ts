import { createHash, randomBytes } from 'node:crypto';

// 폰 캘린더가 구독하는 ics 주소의 토큰 (캘린더 C4, 2026-12-11). 폰 캘린더는 로그인하지 못해 주소의 토큰이 권한이다.
// 원문은 만든 응답에 한 번, DB에는 sha256만 (바깥 연결의 키 ServiceSecret과 같은 방식)
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 토큰 규칙. 만들기(서비스)와 찾기(쿼리)가 함께 쓴다
export class CalendarFeedSecret {
  static readonly PREFIX = 'moida_cal_';
  /** 화면에 보일 앞부분의 길이 (PREFIX 뒤 4자) */
  private static readonly SHOWN = 4;
  private static readonly SHAPE = /^moida_cal_[A-Za-z0-9_-]{43}$/;

  /** 새 원문 (moida_cal_ + 32바이트) */
  static token(): string {
    return `${CalendarFeedSecret.PREFIX}${randomBytes(32).toString('base64url')}`;
  }

  static hashOf(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  static prefixOf(token: string): string {
    return token.slice(0, CalendarFeedSecret.PREFIX.length + CalendarFeedSecret.SHOWN);
  }

  /** 모양이 맞는 토큰인가 (틀린 것은 DB에 묻지 않는다) */
  static isToken(token: string): boolean {
    return CalendarFeedSecret.SHAPE.test(token);
  }
}
