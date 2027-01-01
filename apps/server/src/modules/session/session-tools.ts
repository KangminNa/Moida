import { Injectable } from '@nestjs/common';
import type { BaseTool, ToolTextBody } from '../platform';
import { SessionLeftAnswerTool, SessionLeftTakeTool } from './left/session-left.tool';
import { SessionNoteAnswerTool, SessionNoteTakeTool } from './note/session-note.tool';
import { SessionCardsTool, SessionPlanTool, SessionRelatedTool } from './plan/session-plan.tool';
import { SessionPushTool } from './push/session-push.tool';
import {
  SessionFindTool,
  SessionOutlineTool,
  SessionReadTool,
  SessionTrailTool,
} from './read/session-read.tool';
import {
  SessionRuleAnswerTool,
  SessionRulesTool,
  SessionRuleTakeTool,
} from './rule/session-rule.tool';
import texts from './session.tools.ko.json';
import { SessionSharedTool, SessionShareMarkTool } from './share/session-share.tool';

// session이 여는 MCP 도구 목록 (S1b 넣기, S1c 당겨 읽기). 새 도구는 여기에만 더한다 (mcp 모듈은 모으기만 한다)
@Injectable()
export class SessionTools {
  /** 도구 클래스: SessionModule이 providers에 펼친다 */
  static readonly PROVIDERS = [
    SessionPushTool,
    SessionFindTool,
    SessionOutlineTool,
    SessionReadTool,
    SessionTrailTool,
    SessionCardsTool,
    SessionPlanTool,
    SessionRelatedTool,
    SessionSharedTool,
    SessionShareMarkTool,
    SessionRulesTool,
    SessionRuleTakeTool,
    SessionRuleAnswerTool,
    SessionNoteTakeTool,
    SessionNoteAnswerTool,
    SessionLeftTakeTool,
    SessionLeftAnswerTool,
  ];

  readonly tools: readonly BaseTool[];
  /** 도구의 설명 · 칸 설명 (AI 도구 · CLI가 읽는 글) */
  readonly texts: Readonly<Record<string, ToolTextBody>> = texts;

  constructor(
    push: SessionPushTool,
    find: SessionFindTool,
    outline: SessionOutlineTool,
    read: SessionReadTool,
    trail: SessionTrailTool,
    cards: SessionCardsTool,
    plan: SessionPlanTool,
    related: SessionRelatedTool,
    shared: SessionSharedTool,
    shareMark: SessionShareMarkTool,
    rules: SessionRulesTool,
    ruleTake: SessionRuleTakeTool,
    ruleAnswer: SessionRuleAnswerTool,
    noteTake: SessionNoteTakeTool,
    noteAnswer: SessionNoteAnswerTool,
    leftTake: SessionLeftTakeTool,
    leftAnswer: SessionLeftAnswerTool,
  ) {
    this.tools = [
      push,
      find,
      outline,
      read,
      trail,
      cards,
      plan,
      related,
      shared,
      shareMark,
      rules,
      ruleTake,
      ruleAnswer,
      noteTake,
      noteAnswer,
      leftTake,
      leftAnswer,
    ];
  }
}
