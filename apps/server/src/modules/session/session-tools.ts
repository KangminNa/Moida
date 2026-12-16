import { Injectable } from '@nestjs/common';
import type { BaseTool, ToolTextBody } from '../platform';
import { SessionPushTool } from './push/session-push.tool';
import texts from './session.tools.ko.json';

// session이 여는 MCP 도구 목록 (S1b). 새 도구는 여기에만 더한다 (mcp 모듈은 모으기만 한다)
@Injectable()
export class SessionTools {
  /** 도구 클래스: SessionModule이 providers에 펼친다 */
  static readonly PROVIDERS = [SessionPushTool];

  readonly tools: readonly BaseTool[];
  /** 도구의 설명 · 칸 설명 (AI 도구 · CLI가 읽는 글) */
  readonly texts: Readonly<Record<string, ToolTextBody>> = texts;

  constructor(push: SessionPushTool) {
    this.tools = [push];
  }
}
