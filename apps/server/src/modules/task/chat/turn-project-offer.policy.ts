import { Actor, Forbidden, RuleViolation } from '../../platform';

/** 프로젝트로 열 때 이어질 작업 한 줄: 작업 종류와 그 작업에서 할 일 */
export interface TurnProjectLane {
  kind: 'browser' | 'design' | 'code' | 'video';
  note: string;
}

/** 회차 작업의 payload.chat.projectOffer: 왜 프로젝트로 여는지 한 줄 · 이어질 작업들 */
export interface TurnProjectOfferRow {
  summary: string;
  lanes: TurnProjectLane[];
}

/** payload.chat의 칸 가운데 프로젝트 제안이 보는 것 */
type TurnChat = { chatId?: unknown; reply?: unknown; review?: unknown; projectOffer?: unknown };

// 프로젝트로 열기 제안 (2026-12-09, 콘솔 첫 화면 개편): 대화는 프로젝트 없이 시작한다. 일이 디자인 · 코드 · 영상 · 브라우저
// 작업으로 이어지면 대표가 MCP project_offer로 "프로젝트로 열까요?" 카드를 내고 회차를 끝낸다. 여는 것은 관리자가 누를 때만
// (POST api/chats/:id/project). 대표의 대화 회차만, 한 회차에 한 번. 상태 없음
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. ProjectOfferService · TurnDeliver가 쓴다
export class TurnProjectOffer {
  static readonly KINDS = ['browser', 'design', 'code', 'video'] as const;
  static readonly SUMMARY_MAX = 300;
  static readonly NOTE_MAX = 80;

  /** 제안을 적은 새 payload. 대표의 대화 회차가 아니면 Forbidden, 이미 냄 · 작업 없음 · 같은 종류 두 번이면 RuleViolation */
  static declare(
    payload: Readonly<Record<string, unknown>>,
    offer: TurnProjectOfferRow,
  ): Record<string, unknown> {
    const chat = (payload.chat ?? null) as TurnChat | null;
    if (typeof chat?.chatId !== 'string' || chat.reply === true || chat.review === true)
      throw new Forbidden(Actor.AGENT, '대화 회차를 맡은 대표만 프로젝트를 제안해요');
    if (chat.projectOffer !== undefined)
      throw new RuleViolation('이번 회차에서 이미 프로젝트를 제안했어요');
    if (offer.lanes.length === 0) throw new RuleViolation('이어질 작업을 하나 이상 적어요');
    if (new Set(offer.lanes.map((l) => l.kind)).size !== offer.lanes.length)
      throw new RuleViolation('같은 종류의 작업을 두 번 적었어요');
    return { ...payload, chat: { ...chat, projectOffer: offer } };
  }

  /** 이 회차가 프로젝트를 제안했는가: 묻는 것이 결과라 받을 것을 검사하지 않는다 (TurnDeliver) */
  static offered(payload: unknown): boolean {
    const chat = ((payload ?? {}) as { chat?: TurnChat }).chat;
    return typeof chat?.projectOffer === 'object' && chat.projectOffer !== null;
  }

  /** 대화 소식 한 줄 (question: 관리자가 정할 차례) */
  static news(offer: TurnProjectOfferRow): string {
    return `프로젝트로 열지 물었어요: ${offer.summary}`;
  }
}
