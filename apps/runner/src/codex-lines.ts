import type { Json } from './json';

/**
 * codex app-server의 알림을 codex exec --json의 줄 모양으로 바꾼다 (0.164.0 · 0.180.0에서 잰 모양). 실행마다 하나.
 * 두 방식의 출력을 CodexStream 하나가 읽게 하려는 것이다. exec에 없는 것은 둘:
 *   item.completed user_message   AI가 읽은 사람의 말 (client_id = 우리가 붙인 uuid)
 *   agent_message.delta           쓰는 중인 답의 조각 (LiveDraft)
 */
export class CodexLines {
  private static readonly NO_USAGE = {
    input_tokens: 0,
    cached_input_tokens: 0,
    output_tokens: 0,
  };
  /** 지금까지의 토큰 합 (thread/tokenUsage/updated)과 앞 차례까지 알린 합 */
  private total = CodexLines.NO_USAGE;
  private told = CodexLines.NO_USAGE;

  /** 알림 하나의 줄. 쓰지 않는 알림이면 null */
  of(method: string, params: Json): object | null {
    switch (method) {
      case 'item/started':
        return { type: 'item.started', item: CodexLines.item(params.child('item')) };
      case 'item/completed':
        return { type: 'item.completed', item: CodexLines.item(params.child('item')) };
      case 'item/agentMessage/delta':
        return { type: 'agent_message.delta', delta: params.text('delta') };
      case 'thread/tokenUsage/updated':
        this.count(params.child('tokenUsage').child('total'));
        return null;
      case 'turn/completed':
        return this.turnEnd(params.child('turn'));
      case 'error':
        return { type: 'error', message: params.child('error').text('message') };
      default:
        return null;
    }
  }

  private count(total: Json): void {
    this.total = {
      input_tokens: total.number('inputTokens'),
      cached_input_tokens: total.number('cachedInputTokens'),
      output_tokens: total.number('outputTokens'),
    };
  }

  /** 차례의 끝. 토큰은 이 차례의 몫만 (답이 여럿일 수 있다) */
  private turnEnd(turn: Json): object {
    const { total, told } = this;
    this.told = total;
    if (turn.text('status') !== 'completed')
      return { type: 'turn.failed', error: { message: turn.child('error').text('message') } };
    return {
      type: 'turn.completed',
      usage: {
        input_tokens: total.input_tokens - told.input_tokens,
        cached_input_tokens: total.cached_input_tokens - told.cached_input_tokens,
        output_tokens: total.output_tokens - told.output_tokens,
      },
    };
  }

  /** mcpToolCall → mcp_tool_call, aggregatedOutput → aggregated_output. 도구의 입력 · 결과 안은 건드리지 않는다 */
  private static item(item: Json): object {
    const named = item.keys().map((key) => [CodexLines.snake(key), item.field(key)] as const);
    return { ...Object.fromEntries(named), type: CodexLines.snake(item.text('type')) };
  }

  private static snake(name: string): string {
    return name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);
  }
}
