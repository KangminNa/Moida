/** 지난 세션 묶음의 글자 예산 (C4b) */
export class SessionBudgetView {
  constructor(
    private readonly kind: string,
    private readonly budget: number,
  ) {}

  toJSON() {
    return { for: this.kind, budget: this.budget };
  }
}
