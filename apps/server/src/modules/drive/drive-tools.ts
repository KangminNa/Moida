import { Injectable } from '@nestjs/common';
import type { BaseTool, ToolTextBody } from '../platform';
import texts from './drive.tools.ko.json';
import { DrivePutTool, DriveReadTool, DriveTool } from './tree/drive-file.tool';

// drive가 AI에게 여는 MCP 도구 목록 (파일 D4). 새 도구는 여기에만 더한다 (mcp 모듈은 모으기만 한다)
@Injectable()
export class DriveTools {
  /** 도구 클래스: DriveModule이 providers에 펼친다 */
  static readonly PROVIDERS = [DriveTool, DriveReadTool, DrivePutTool];

  readonly tools: readonly BaseTool[];
  /** 도구의 설명 · 칸 설명 (AI가 읽는 글) */
  readonly texts: Readonly<Record<string, ToolTextBody>> = texts;

  constructor(drive: DriveTool, read: DriveReadTool, put: DrivePutTool) {
    this.tools = [drive, read, put];
  }
}
