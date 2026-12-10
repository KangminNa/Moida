/**
 * 브라우저 동작 묶어 보내기 (2026-12-10): AI가 Playwright MCP 동작 여럿을 JSON 목록 하나로 보내면 러너가 차례로 부른다.
 * 모델이 동작마다 한 번씩 생각하던 왕복을 줄인다. 코드 조각이 아니라 동작 목록이라 페이지 · 러너에서 AI의 코드가 돌지 않고,
 * 단계마다 같은 Playwright MCP 도구를 거치니 관문(허용 출처) · 마지막 버튼 멈춤 · 파일 칸 규칙도 그대로다.
 * 한 단계가 실패하면 거기서 멈추고, 중간 단계의 답(페이지 스냅숏)은 버리고 마지막 단계의 답만 돌려준다
 */
export class BrowserBatch {
  static readonly TOOL = 'browser_batch';
  static readonly MAX_STEPS = 20;
  /** 묶음에 넣을 수 있는 동작: 페이지를 움직이는 Playwright MCP 도구만 (읽기는 마지막 답에 스냅숏이 실린다) */
  static readonly STEP_TOOLS: ReadonlySet<string> = new Set([
    'browser_click',
    'browser_type',
    'browser_fill_form',
    'browser_select_option',
    'browser_press_key',
    'browser_hover',
    'browser_drag',
    'browser_navigate',
    'browser_navigate_back',
    'browser_wait_for',
    'browser_file_upload',
    'browser_handle_dialog',
  ]);
  /**
   * AI에게 보이지 않게 하는 Playwright MCP 도구: AI가 쓴 코드를 러너 쪽 Playwright 프로세스에서 그대로 돌린다(RCE와 같다).
   * 묶어 보내기가 그 자리를 대신한다
   */
  static readonly HIDDEN: ReadonlySet<string> = new Set(['browser_run_code_unsafe']);

  /** tools/list에 더하는 도구 설명 */
  static readonly DEFINITION = {
    name: BrowserBatch.TOOL,
    title: 'Run browser steps',
    description:
      '여러 브라우저 동작을 한 번에 차례로 실행합니다. 각 단계는 { "tool": "browser_click", "args": { ... } } 모양이고 args는 그 도구를 따로 부를 때와 같습니다. ' +
      '한 단계가 실패하면 거기서 멈춥니다. 답에는 단계마다 한 줄과 마지막으로 실행한 단계의 결과(페이지 스냅숏)만 실립니다. ' +
      `쓸 수 있는 도구: ${[...BrowserBatch.STEP_TOOLS].join(', ')}. 한 번에 ${BrowserBatch.MAX_STEPS}단계까지.`,
    inputSchema: {
      type: 'object',
      properties: {
        steps: {
          type: 'array',
          minItems: 1,
          maxItems: BrowserBatch.MAX_STEPS,
          items: {
            type: 'object',
            properties: {
              tool: { type: 'string', enum: [...BrowserBatch.STEP_TOOLS] },
              args: { type: 'object' },
            },
            required: ['tool'],
          },
        },
      },
      required: ['steps'],
    },
  };

  private constructor(readonly steps: readonly BatchStep[]) {}

  /** 도구 입력을 단계 목록으로. 모양이 틀리면 까닭 한 줄 */
  static parse(input: unknown): BrowserBatch | string {
    const steps = (input as { steps?: unknown } | null)?.steps;
    if (!Array.isArray(steps) || steps.length === 0) return 'steps에 단계를 하나 이상 넣어 주세요';
    if (steps.length > BrowserBatch.MAX_STEPS)
      return `한 번에 ${BrowserBatch.MAX_STEPS}단계까지예요 (받은 단계 ${steps.length}개)`;
    const parsed: BatchStep[] = [];
    for (const [i, raw] of steps.entries()) {
      const tool = (raw as { tool?: unknown } | null)?.tool;
      const args = (raw as { args?: unknown }).args ?? {};
      if (typeof tool !== 'string' || !BrowserBatch.STEP_TOOLS.has(tool))
        return `${i + 1}단계: 묶음에 넣을 수 없는 도구예요 (${String(tool)})`;
      if (typeof args !== 'object' || args === null || Array.isArray(args))
        return `${i + 1}단계: args는 객체여야 해요`;
      parsed.push(new BatchStep(tool, args as Record<string, unknown>));
    }
    return new BrowserBatch(parsed);
  }
}

export class BatchStep {
  constructor(
    readonly tool: string,
    readonly args: Record<string, unknown>,
  ) {}
}

/** 묶음의 답: 단계마다 한 줄 + 마지막으로 실행한 단계의 결과 */
export class BatchReport {
  private readonly lines: string[] = [];
  private last: readonly unknown[] = [];
  private failed = false;

  done(index: number, step: BatchStep, content: readonly unknown[]): void {
    this.lines.push(`${index + 1}. ${step.tool} 완료`);
    this.last = content;
  }

  fail(index: number, step: BatchStep, content: readonly unknown[], total: number): void {
    const rest = total - index - 1;
    this.lines.push(
      `${index + 1}. ${step.tool} 실패${rest > 0 ? ` — 남은 ${rest}단계는 실행하지 않았어요` : ''}`,
    );
    this.last = content;
    this.failed = true;
  }

  /** MCP tools/call의 result */
  toResult(): { content: unknown[]; isError: boolean } {
    return {
      content: [{ type: 'text', text: this.lines.join('\n') }, ...this.last],
      isError: this.failed,
    };
  }
}
