import { Actor, Forbidden, RuleViolation } from '../../platform';

/**
 * 시안 하나: 결과물(HTML) · 제목 · 한 줄 설명 · 러너가 찍은 그림 (없으면 null).
 * Penpot 시안(G3)이면 결과물 대신 작업의 그림 버전(roomVersionId · itemId · roomId)이고 그림 칸은 비운다
 */
export interface TurnDraftRow {
  outputId: string | null;
  roomVersionId: string | null;
  itemId: string | null;
  roomId: string | null;
  name: string;
  title: string;
  note: string;
  desktop: string | null;
  phone: string | null;
}

/** 회차 작업의 payload.chat.drafts: 무엇을 고르는지 한 줄 · 고르면 다음 단계로 갈 일감 · 시안들 */
export interface TurnDraftsRow {
  summary: string;
  workItemId: string | null;
  drafts: TurnDraftRow[];
}

/** payload.chat의 칸 가운데 시안 고르기가 보는 것 */
type TurnChat = {
  chatId?: unknown;
  reply?: unknown;
  review?: unknown;
  drafts?: unknown;
};

// 시안 고르기 (docs/운영.md 13.4, P4): 디자이너 에이전트가 낸 동작하는 HTML 시안 2~3벌을 대표가 MCP offer_drafts로
// 대화에 카드로 내고 그 회차를 끝낸다. 관리자가 카드에서 하나를 고르면(일감이 있으면 그 일감의 고른 시안 · 다음 단계)
// 고른 것이 다음 회차의 메시지가 된다. 고른 시안이 개발 단계의 출발점이다. 내는 것은 대표의 대화 회차만,
// 덧붙인 말의 답 · 검토는 아니다. 한 회차에 한 번. 상태 없음
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. ChatDraftsService · TurnDeliver가 쓴다
export class TurnDrafts {
  static readonly MIN = 2;
  static readonly MAX = 3;
  static readonly SUMMARY_MAX = 300;
  static readonly TITLE_MAX = 80;
  static readonly NOTE_MAX = 300;

  /** 시안을 적은 새 payload. 대표의 대화 회차가 아니면 Forbidden, 이미 냄 · 시안 수 · 겹침이면 RuleViolation */
  static declare(
    payload: Readonly<Record<string, unknown>>,
    drafts: TurnDraftsRow,
  ): Record<string, unknown> {
    const chat = (payload.chat ?? null) as TurnChat | null;
    if (typeof chat?.chatId !== 'string' || chat.reply === true || chat.review === true)
      throw new Forbidden(Actor.AGENT, '대화 회차를 맡은 대표만 시안을 내요');
    if (chat.drafts !== undefined) throw new RuleViolation('이번 회차에서 이미 시안을 냈어요');
    const n = drafts.drafts.length;
    if (n < TurnDrafts.MIN || n > TurnDrafts.MAX)
      throw new RuleViolation(`시안은 ${TurnDrafts.MIN}~${TurnDrafts.MAX}벌이에요`);
    if (new Set(drafts.drafts.map((d) => d.outputId ?? d.roomVersionId)).size !== n)
      throw new RuleViolation('같은 시안을 두 번 냈어요');
    // 일감의 고른 시안은 결과물(HTML)만 적는다 (work_items.design_output_id): Penpot 시안은 일감 없이 낸다
    if (drafts.workItemId !== null && drafts.drafts.some((d) => d.outputId === null))
      throw new RuleViolation(
        'Penpot 시안은 work_item_id 없이 내요 (일감의 고른 시안은 HTML 결과물만)',
      );
    return { ...payload, chat: { ...chat, drafts } };
  }

  /** 이 회차가 시안을 냈는가 (회차 작업의 payload): 고르는 것이 결과라 받을 것을 검사하지 않는다 (TurnDeliver) */
  static offered(payload: unknown): boolean {
    const chat = ((payload ?? {}) as { chat?: TurnChat }).chat;
    return typeof chat?.drafts === 'object' && chat.drafts !== null;
  }

  /** 대화 소식 한 줄 (question: 관리자가 고를 차례) */
  static news(drafts: TurnDraftsRow): string {
    return `시안 ${drafts.drafts.length}벌을 냈어요: ${drafts.summary}`;
  }
}
