import { Injectable } from '@nestjs/common';
import type { BaseTool, ToolTextBody } from '../platform';
import { RoomBriefTool } from './brief/brief.tool';
import { RoomCommentTool, RoomDesignCommentTool } from './comment/comment.tool';
import {
  RoomDesignApiTool,
  RoomDesignCodeTool,
  RoomDesignKeepTool,
  RoomDesignNewTool,
  RoomDesignShotTool,
  RoomDesignTool,
} from './design/design.tool';
import { RoomCardTool } from './item/card.tool';
import { RoomPutTool, RoomTool } from './item/item.tool';
import { RoomReviewDoneTool } from './review/review.tool';
import { RoomDownloadBeginTool } from './room/handoff-file.tool';
import { ProjectRoomsTool, RoomHandoffTool, RoomOpenTool } from './room/room.tool';
import { RoomTemplateTool, TemplateProposeTool } from './template/template.tool';
import texts from './workshop.tools.ko.json';

// workshop이 AI에게 여는 MCP 도구 목록 (docs/작업장.md 12.6). 새 도구는 여기에만 더한다 (mcp 모듈은 모으기만 한다)
@Injectable()
export class WorkshopTools {
  /** 도구 클래스: WorkshopModule이 providers에 펼친다 */
  static readonly PROVIDERS = [
    RoomTool,
    RoomPutTool,
    RoomCardTool,
    RoomCommentTool,
    RoomBriefTool,
    RoomReviewDoneTool,
    RoomDesignTool,
    RoomDesignCodeTool,
    RoomDesignApiTool,
    RoomDesignShotTool,
    RoomDesignKeepTool,
    RoomDesignNewTool,
    RoomDesignCommentTool,
    RoomTemplateTool,
    TemplateProposeTool,
    ProjectRoomsTool,
    RoomOpenTool,
    RoomHandoffTool,
    RoomDownloadBeginTool,
  ];

  readonly tools: readonly BaseTool[];
  /** 도구의 설명 · 칸 설명 (AI가 읽는 글) */
  readonly texts: Readonly<Record<string, ToolTextBody>> = texts;

  constructor(
    room: RoomTool,
    put: RoomPutTool,
    card: RoomCardTool,
    comment: RoomCommentTool,
    brief: RoomBriefTool,
    reviewDone: RoomReviewDoneTool,
    design: RoomDesignTool,
    designCode: RoomDesignCodeTool,
    designApi: RoomDesignApiTool,
    designShot: RoomDesignShotTool,
    designKeep: RoomDesignKeepTool,
    designNew: RoomDesignNewTool,
    designComment: RoomDesignCommentTool,
    template: RoomTemplateTool,
    propose: TemplateProposeTool,
    projectRooms: ProjectRoomsTool,
    open: RoomOpenTool,
    handoff: RoomHandoffTool,
    download: RoomDownloadBeginTool,
  ) {
    // 프로젝트의 작업 (C2): project_rooms · room_open · room_handoff(H)(Moda 에이전트만)
    // 넘겨받은 파일 (K3b-1): room_download_begin은 코드 칸의 러너가 inputs/handoff/에 내려 둘 때 부른다
    // 템플릿 (W4a): 읽기 room_template, 회고의 제안 template_propose
    // 디자인 도구 (W3f-1): Moida가 Moda 에이전트의 키로 Penpot MCP를 부른다
    this.tools = [
      room,
      put,
      card,
      comment,
      brief,
      reviewDone,
      design,
      designCode,
      designApi,
      designShot,
      designKeep,
      designNew,
      designComment,
      template,
      propose,
      projectRooms,
      open,
      handoff,
      download,
    ];
  }
}
