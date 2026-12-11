import { Actor, Forbidden, RuleViolation } from '../../platform';
import type { RunBudget } from './project-run';
import type { RunCriterion } from './run-criteria.policy';

/** 회차 작업의 payload.chat.runOffer: 목표(summary) · 끝 조건 · 예산 (화면의 "끝까지 시작" 카드가 그대로 보낸다) */
export interface RunOfferRow {
  summary: string;
  done: RunCriterion[];
  budget: RunBudget;
}

/** payload.chat의 칸 가운데 끝까지 제안이 보는 것 */
type TurnChat = { chatId?: unknown; reply?: unknown; review?: unknown; runOffer?: unknown };

// 끝까지 모드 제안 (2026-12-11 R3, docs/운영.md 13.7): 관리자가 "끝까지 해 줘"처럼 맡기면 대표가 MCP project_run_propose로
// 목표 · 끝 조건 · 예산을 카드로 내고 회차를 끝낸다. 시작은 관리자가 카드에서 누를 때만 (POST api/projects/:id/runs,
// 돈이 드는 시작이라 사람, 원칙 7). 대표의 대화 회차만, 한 회차에 한 번. 상태 없음 (TurnProjectOffer와 같은 모양)
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. ProjectRunService · TurnDeliver가 쓴다
export class RunOffer {
  /** 제안을 적은 새 payload. 대표의 대화 회차가 아니면 Forbidden, 이미 냈으면 RuleViolation */
  static declare(
    payload: Readonly<Record<string, unknown>>,
    offer: RunOfferRow,
  ): Record<string, unknown> {
    const chat = (payload.chat ?? null) as TurnChat | null;
    if (typeof chat?.chatId !== 'string' || chat.reply === true || chat.review === true)
      throw new Forbidden(Actor.AGENT, '대화 회차를 맡은 대표만 끝까지 모드를 제안해요');
    if (chat.runOffer !== undefined)
      throw new RuleViolation('이번 회차에서 이미 끝까지 모드를 제안했어요');
    return { ...payload, chat: { ...chat, runOffer: offer } };
  }

  /** 이 회차가 끝까지 모드를 제안했는가: 묻는 것이 결과라 받을 것을 검사하지 않는다 (TurnDeliver) */
  static offered(payload: unknown): boolean {
    const chat = ((payload ?? {}) as { chat?: TurnChat }).chat;
    return typeof chat?.runOffer === 'object' && chat.runOffer !== null;
  }

  /** 대화 소식 한 줄 (question: 관리자가 정할 차례) */
  static news(offer: RunOfferRow): string {
    return `끝까지 모드를 제안했어요: ${offer.summary}`;
  }
}
