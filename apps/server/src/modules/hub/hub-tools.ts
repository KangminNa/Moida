import { Injectable } from '@nestjs/common';
import type { BaseTool, ToolTextBody } from '../platform';
import {
  HubCommandRunTool,
  HubCommandSaveTool,
  HubCommandsTool,
  HubCommandTakeTool,
  HubCommandTidyAnswerTool,
} from './command/command.tool';
import { HubListTool } from './computer/hub-list.tool';
import texts from './hub.tools.ko.json';
import { HubL2AnswerTool, HubL2TakeTool } from './l2/hub-l2.tool';
import { SiteAddTool, SiteRemoveTool, SitesHereTool } from './my-site/my-site.tool';
import { HubNoteAnswerTool, HubNoteTakeTool } from './note/app-note.tool';
import { HubReplyTool, HubRunTool, HubStatusTool, HubStopTool } from './script/script.tool';
import { HubActTool, HubDoTool, HubLookTool } from './script/script-look.tool';
import { HubShareAskTool } from './share/share-request.tool';
import { HubFileKeepTool, HubFileOfferTool, HubFileTool } from './transfer/hub-transfer.tool';

// hub가 여는 MCP 도구 목록 (H1). 새 도구는 여기에만 더한다 (mcp 모듈은 모으기만 한다)
@Injectable()
export class HubTools {
  /** 도구 클래스: HubModule이 providers에 펼친다 */
  static readonly PROVIDERS = [
    HubListTool,
    HubShareAskTool,
    HubRunTool,
    HubStatusTool,
    HubReplyTool,
    HubStopTool,
    HubFileTool,
    HubFileKeepTool,
    HubFileOfferTool,
    HubL2TakeTool,
    HubL2AnswerTool,
    HubCommandsTool,
    HubCommandRunTool,
    HubCommandSaveTool,
    HubCommandTakeTool,
    HubCommandTidyAnswerTool,
    HubLookTool,
    HubActTool,
    HubDoTool,
    HubNoteTakeTool,
    HubNoteAnswerTool,
    SitesHereTool,
    SiteAddTool,
    SiteRemoveTool,
  ];

  readonly tools: readonly BaseTool[];
  /** 도구의 설명 · 칸 설명 (AI 도구 · CLI가 읽는 글) */
  readonly texts: Readonly<Record<string, ToolTextBody>> = texts;

  constructor(
    list: HubListTool,
    shareAsk: HubShareAskTool,
    run: HubRunTool,
    status: HubStatusTool,
    reply: HubReplyTool,
    stop: HubStopTool,
    file: HubFileTool,
    keep: HubFileKeepTool,
    offer: HubFileOfferTool,
    l2Take: HubL2TakeTool,
    l2Answer: HubL2AnswerTool,
    commands: HubCommandsTool,
    commandRun: HubCommandRunTool,
    commandSave: HubCommandSaveTool,
    commandTake: HubCommandTakeTool,
    commandTidy: HubCommandTidyAnswerTool,
    look: HubLookTool,
    act: HubActTool,
    does: HubDoTool,
    noteTake: HubNoteTakeTool,
    noteAnswer: HubNoteAnswerTool,
    sitesHere: SitesHereTool,
    siteAdd: SiteAddTool,
    siteRemove: SiteRemoveTool,
  ) {
    this.tools = [
      list,
      shareAsk,
      run,
      status,
      reply,
      stop,
      file,
      keep,
      offer,
      l2Take,
      l2Answer,
      commands,
      commandRun,
      commandSave,
      commandTake,
      commandTidy,
      look,
      act,
      does,
      noteTake,
      noteAnswer,
      sitesHere,
      siteAdd,
      siteRemove,
    ];
  }
}
