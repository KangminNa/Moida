import type { Json } from './json';
import { RunEvent } from './progress';

/**
 * AI CLI가 낸 도구 오류를 화면의 한 줄로 (2026-12-07 버그: 진행 줄 · 실행 기록에 `<tool_use_error>` 원문이 보였다).
 * 태그를 벗기고, 흔한 CLI 오류는 짧은 한국어로 바꾼다. 서버 도구의 오류(이미 한국어 문구)는 그대로 둔다
 */
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 바꾸기 한 곳. 두 스트림이 쓴다
export class ToolErrorText {
  private static readonly MAX = 300;

  static readable(raw: string): string {
    const text = raw.replace(/<\/?tool_use_error>/g, '').trim();
    const missing = /No such tool available:\s*(\S+)/i.exec(text);
    if (missing) return `쓸 수 없는 도구를 불렀어요: ${ToolErrorText.toolName(missing[1] ?? '')}`;
    if (/^InputValidationError\b/i.test(text)) {
      const tool = /^InputValidationError:\s*(\S+)/i.exec(text)?.[1];
      return tool
        ? `도구 입력이 맞지 않아요: ${ToolErrorText.toolName(tool)}`
        : '도구 입력이 맞지 않아요';
    }
    if (text === '') return '도구가 실패했어요';
    return text.length > ToolErrorText.MAX ? `${text.slice(0, ToolErrorText.MAX)}…` : text;
  }

  /** 실행 기록의 오류 한 줄 */
  static event(raw: string): RunEvent {
    return new RunEvent(RunEvent.ERROR, ToolErrorText.readable(raw), 0);
  }

  /** Claude의 tool_result 블록의 글 (글 하나거나 조각 목록) */
  static body(block: Json): string {
    return (
      block.text('content') ||
      block
        .list('content')
        .map((part) => part.text('text'))
        .join('\n')
    );
  }

  /** mcp__moida__set_deliver → set_deliver */
  private static toolName(name: string): string {
    return name.replace(/^mcp__[^_]+(?:_[^_]+)*?__/, '').replace(/[.,]$/, '');
  }
}
