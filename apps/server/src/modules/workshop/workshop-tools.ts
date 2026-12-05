import { Injectable } from '@nestjs/common';
import type { BaseTool, ToolTextBody } from '../platform';
import { RoomBriefTool } from './brief/brief.tool';
import { RoomCommentTool, RoomDesignCommentTool } from './comment/comment.tool';
import {
  RoomDesignApiTool,
  RoomDesignCodeTool,
  RoomDesignShotTool,
  RoomDesignTool,
} from './design/design.tool';
import { RoomPutTool, RoomTool } from './item/item.tool';
import { RoomReviewDoneTool } from './review/review.tool';
import texts from './workshop.tools.ko.json';

// workshop이 AI에게 여는 MCP 도구 목록 (docs/작업장.md 12.6). 새 도구는 여기에만 더한다 (mcp 모듈은 모으기만 한다)
@Injectable()
export class WorkshopTools {
  /** 도구 클래스: WorkshopModule이 providers에 펼친다 */
  static readonly PROVIDERS = [
    RoomTool,
    RoomPutTool,
    RoomCommentTool,
    RoomBriefTool,
    RoomReviewDoneTool,
    RoomDesignTool,
    RoomDesignCodeTool,
    RoomDesignApiTool,
    RoomDesignShotTool,
    RoomDesignCommentTool,
  ];

  readonly tools: readonly BaseTool[];
  /** 도구의 설명 · 칸 설명 (AI가 읽는 글) */
  readonly texts: Readonly<Record<string, ToolTextBody>> = texts;

  constructor(
    room: RoomTool,
    put: RoomPutTool,
    comment: RoomCommentTool,
    brief: RoomBriefTool,
    reviewDone: RoomReviewDoneTool,
    design: RoomDesignTool,
    designCode: RoomDesignCodeTool,
    designApi: RoomDesignApiTool,
    designShot: RoomDesignShotTool,
    designComment: RoomDesignCommentTool,
  ) {
    // 디자인 도구 (W3f-1): Moida가 Moda 에이전트의 키로 Penpot MCP를 부른다
    this.tools = [
      room,
      put,
      comment,
      brief,
      reviewDone,
      design,
      designCode,
      designApi,
      designShot,
      designComment,
    ];
  }
}
