import { BaseRequest } from '../../platform';

// 판정 입력 (docs/검색.md 13c). 모양만 보고, 관련도 값 · 표본 안인지는 Judgment · JudgmentService가 본다

/** 판정 일의 판정 묶음 (MCP save_judgments { run_id, items: [{ key, card_id, grade }] }) */
export class SaveJudgmentsInput extends BaseRequest {
  static readonly MAX = 200;

  private constructor(
    readonly runId: string,
    readonly items: readonly { key: string; cardId: string; grade: number }[],
  ) {
    super();
  }

  static from(raw: unknown): SaveJudgmentsInput {
    return BaseRequest.read(raw, (f) => {
      const items = f.nestedList('items', SaveJudgmentsInput.MAX).map((item) => ({
        key: item.text('key', 600),
        cardId: item.uuid('card_id'),
        grade: item.integer('grade', 0, 2),
      }));
      if (items.length === 0) f.reject('items', '판정을 하나 이상 넣어 주세요');
      return new SaveJudgmentsInput(f.uuid('run_id'), items);
    });
  }
}

/** 관리자의 판정 하나 (POST api/search/judgments { key, cardId, grade }) */
export class OwnerJudgmentInput extends BaseRequest {
  private constructor(
    readonly key: string,
    readonly cardId: string,
    readonly grade: number,
  ) {
    super();
  }

  static from(raw: unknown): OwnerJudgmentInput {
    return BaseRequest.read(
      raw,
      (f) => new OwnerJudgmentInput(f.text('key', 600), f.uuid('cardId'), f.integer('grade', 0, 2)),
    );
  }
}

/** 질문 하나의 판정 보기 (GET api/search/judgments/key?key=) */
export class JudgmentKeyInput extends BaseRequest {
  private constructor(readonly key: string) {
    super();
  }

  static from(raw: unknown): JudgmentKeyInput {
    return BaseRequest.read(raw, (f) => new JudgmentKeyInput(f.text('key', 600)));
  }
}
