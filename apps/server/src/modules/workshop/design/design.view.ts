/** Penpot MCP의 답: 글과 (있으면) 그림. 그림은 AI가 그림으로 본다 (MCP image) */
export class DesignAnswerView {
  constructor(
    private readonly fields: Record<string, unknown>,
    private readonly pictures: readonly { data: string; mimeType: string }[] = [],
  ) {}

  toJSON() {
    return this.fields;
  }

  images(): readonly { data: string; mimeType: string }[] {
    return this.pictures;
  }
}
