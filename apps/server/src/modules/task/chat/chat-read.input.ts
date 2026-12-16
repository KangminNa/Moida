import { BaseRequest } from '../../platform';

// MCP chat_read 입력 (S1c 2026-12-16, docs/세션.md 7장): 대화의 앞 회차를 범위로 당겨 읽는다
export class ChatReadInput extends BaseRequest {
  /** 한 번에 읽는 회차 수 */
  static readonly TURNS_MAX = 10;

  private constructor(
    /** 비우면 이 일의 대화 */
    readonly chatId: string | null,
    readonly fromTurn: number,
    readonly toTurn: number,
  ) {
    super();
  }

  static fromTool(raw: unknown): ChatReadInput {
    return BaseRequest.read(raw, (f) => {
      const from = f.integer('from_turn', 1, 1_000_000);
      const to = f.optionalInteger('to_turn', 1, 1_000_000) ?? from + ChatReadInput.TURNS_MAX - 1;
      if (to < from) f.reject('to_turn', 'from_turn보다 작아요');
      return new ChatReadInput(
        f.optionalText('chat_id', 36) === null ? null : f.uuid('chat_id'),
        from,
        Math.min(to, from + ChatReadInput.TURNS_MAX - 1),
      );
    });
  }
}
