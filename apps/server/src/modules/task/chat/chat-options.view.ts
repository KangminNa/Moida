/** 고를 수 있는 값 하나 */
type Choice = { readonly value: string; readonly label: string };

/** MCP chat_options: 이 대화를 할 AI에서 고를 수 있는 모델 · 생각 정도와 지금 고른 것. 빈 글은 기본(base) */
export class ChatOptionsView {
  constructor(
    private readonly engine: { readonly name: string; readonly label: string },
    private readonly models: readonly Choice[],
    private readonly efforts: readonly string[],
    /** 고르지 않으면 쓰는 것 (설정 › Moda 에이전트). 빈 글은 AI 도구의 기본 */
    private readonly base: { readonly model: string; readonly effort: string },
    private readonly chosen: { readonly model: string; readonly effort: string },
  ) {}

  toJSON() {
    return {
      engine: this.engine,
      models: this.models,
      efforts: this.efforts,
      base: this.base,
      chosen: this.chosen,
    };
  }
}
