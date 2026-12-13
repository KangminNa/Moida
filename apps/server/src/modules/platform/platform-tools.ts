import { Injectable } from '@nestjs/common';
import type { BaseTool } from './base/base-tool';
import type { ToolTextBody } from './base/tool-texts';
import { ErrorMarkSettleTool, ErrorMarksTool } from './error-mark/error-mark.tool';
import { FindTool } from './find/find.tool';
import texts from './platform.tools.ko.json';

// platform이 AI에게 여는 MCP 도구 목록 (찾기 · 모은 오류, 2026-12-12). 새 도구는 여기에만 더한다 (mcp 모듈은 모으기만 한다)
@Injectable()
export class PlatformTools {
  /** 도구 클래스: PlatformModule이 providers에 펼친다 */
  static readonly PROVIDERS = [FindTool, ErrorMarksTool, ErrorMarkSettleTool];

  readonly tools: readonly BaseTool[];
  /** 도구의 설명 · 칸 설명 (AI가 읽는 글) */
  readonly texts: Readonly<Record<string, ToolTextBody>> = texts;

  constructor(find: FindTool, errors: ErrorMarksTool, settle: ErrorMarkSettleTool) {
    this.tools = [find, errors, settle];
  }
}
