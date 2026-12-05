import { RuleViolation } from '../../platform';

/** 회원 대화가 막힌 까닭 (화면이 가른다) */
type TalkClosed = 'talk_closed' | 'talk_no_engine' | 'talk_budget';

// 회원 대화의 문 (작업장 W3c, docs/작업장.md 14.3): 관리자가 예산을 정해야 열리고, API 키로 로그인한 엔진이 있어야 하고,
// 이번 달(UTC) 예산이 남아야 새 말을 받는다 (원칙 9: 회원의 대화는 주인의 구독이 아니라 API 키로 돈다). 도는 일은 끝까지 간다
export class TalkGate {
  private static readonly WHY: Readonly<Record<TalkClosed, string>> = {
    talk_closed: '작업의 대화가 닫혀 있어요',
    talk_no_engine: 'API 키로 로그인한 엔진이 없어요',
    talk_budget: '이번 달 대화 예산을 다 썼어요',
  };

  private constructor(readonly closed: TalkClosed | null) {}

  /** budget · spent는 USD micros (budget null은 닫힘) */
  static of(budget: number | null, keyReady: boolean, spent: number): TalkGate {
    if (budget === null) return new TalkGate('talk_closed');
    if (!keyReady) return new TalkGate('talk_no_engine');
    return new TalkGate(spent >= budget ? 'talk_budget' : null);
  }

  /** 막혔으면 422 (까닭은 reason) */
  assertOpen(): void {
    if (this.closed !== null)
      throw new RuleViolation(TalkGate.WHY[this.closed]).because(this.closed);
  }

  /** 이번 달의 이름 (UTC, 2026-12) */
  static month(now: Date): string {
    return now.toISOString().slice(0, 7);
  }
}
