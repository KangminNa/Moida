import { Injectable } from '@nestjs/common';
import type { BaseTool, ToolTextBody } from '../platform';
import { HubListTool } from './computer/hub-list.tool';
import texts from './hub.tools.ko.json';
import { HubReplyTool, HubRunTool, HubStatusTool, HubStopTool } from './script/script.tool';
import { HubFileKeepTool, HubFileOfferTool, HubFileTool } from './transfer/hub-transfer.tool';

// hub가 여는 MCP 도구 목록 (H1). 새 도구는 여기에만 더한다 (mcp 모듈은 모으기만 한다)
@Injectable()
export class HubTools {
  /** 도구 클래스: HubModule이 providers에 펼친다 */
  static readonly PROVIDERS = [
    HubListTool,
    HubRunTool,
    HubStatusTool,
    HubReplyTool,
    HubStopTool,
    HubFileTool,
    HubFileKeepTool,
    HubFileOfferTool,
  ];

  readonly tools: readonly BaseTool[];
  /** 도구의 설명 · 칸 설명 (AI 도구 · CLI가 읽는 글) */
  readonly texts: Readonly<Record<string, ToolTextBody>> = texts;

  constructor(
    list: HubListTool,
    run: HubRunTool,
    status: HubStatusTool,
    reply: HubReplyTool,
    stop: HubStopTool,
    file: HubFileTool,
    keep: HubFileKeepTool,
    offer: HubFileOfferTool,
  ) {
    this.tools = [list, run, status, reply, stop, file, keep, offer];
  }
}
