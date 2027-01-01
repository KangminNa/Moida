import { Injectable } from '@nestjs/common';
import type { BaseTool, ToolTextBody } from '../platform';
import { AiLoginRefreshTool, AiLoginTool, AiSigninTool } from './ai/ai-login.tool';
import {
  ApiCallTool,
  ApiRunTool,
  ApiToolsTool,
  ProposeApiTool,
} from './api-connector/api-connector.tool';
import { RequestApprovalTool } from './approval/approval.tool';
import { AskAgentTool, StopAgentTool } from './chat/chat.tool';
import { OfferDraftsTool } from './chat/chat-drafts.tool';
import { ChatOptionsTool } from './chat/chat-options.tool';
import { ChatReadTool } from './chat/chat-read.tool';
import { ChatRivalsTool, PickRivalTool } from './chat/chat-rival.tool';
import {
  AgentUpdatesTool,
  AskBriefTool,
  NoteProgressTool,
  PostUpdateTool,
  SetDeliverTool,
} from './chat/chat-update.tool';
import { ProjectOfferTool } from './chat/project-offer.tool';
import { RunLiveTool } from './chat/run-live.tool';
import { WorkFolderTool } from './chat/work-folder.tool';
import { ServiceFindTool, ServicesHereTool, ServicesKnownTool } from './connect/services-here.tool';
import { DecisionNoteTool, DecisionsTool, TurnStopTool } from './decision/decision.tool';
import { ProposeToolTool } from './external-tool/external-tool.tool';
import { RepoHooksSaveTool } from './hook/hook.tool';
import { InboxTool } from './inbox/inbox.tool';
import {
  BeginDownloadTool,
  BeginUploadTool,
  GetOutputTool,
  ListOutputsTool,
} from './output/output.tool';
import { ProjectMapSaveTool, ProjectsTool, ProjectTool } from './project/project.tool';
import { ScheduleActTool, SchedulesHereTool } from './schedule/schedule-app.tool';
import { RunHeldTool, RunResultTool } from './schedule-run/schedule-run.tool';
import { GetSettingsTool, ProposeSettingTool } from './setting-change/setting-change.tool';
import { ProposeSkillTool } from './skill-draft/skill-draft.tool';
import { ProposeLessonTool } from './skill-lesson/skill-lesson.tool';
import { UseSkillTool } from './skill-use/skill-use.tool';
import { DelegateTaskTool, SetPlanTool, WaitSubtasksTool } from './task/delegate.tool';
import { AskLeadTool, ReplyWorkerTool } from './task/lead-talk.tool';
import {
  NextJobsTool,
  ReleaseJobTool,
  ReportProgressTool,
  SubmitResultTool,
} from './task/task.tool';
import texts from './task.tools.ko.json';
import {
  TodoActTool,
  TodoCardsTool,
  TodoOfferTool,
  TodoStartTool,
} from './todo-card/todo-card.tool';
import { FindToolTool } from './tool-finder/tool-finder.tool';
import { ReadUrlTool } from './web/web.tool';

// task가 AI에게 여는 MCP 도구 목록. 새 도구는 여기에만 더한다 (mcp 모듈은 모듈별 목록을 모으기만 한다).
@Injectable()
export class TaskTools {
  /** 모듈의 providers에 펼치는 도구 클래스 (도구를 더하면 여기와 아래 생성자에) */
  static readonly PROVIDERS = [
    NextJobsTool,
    ReportProgressTool,
    RunLiveTool,
    ChatReadTool,
    SubmitResultTool,
    ReleaseJobTool,
    RequestApprovalTool,
    DelegateTaskTool,
    WaitSubtasksTool,
    AskLeadTool,
    ReplyWorkerTool,
    SetPlanTool,
    AiLoginTool,
    AiLoginRefreshTool,
    AiSigninTool,
    BeginUploadTool,
    BeginDownloadTool,
    ListOutputsTool,
    GetOutputTool,
    ReadUrlTool,
    AskAgentTool,
    StopAgentTool,
    ChatRivalsTool,
    ChatOptionsTool,
    PickRivalTool,
    InboxTool,
    AgentUpdatesTool,
    PostUpdateTool,
    SetDeliverTool,
    AskBriefTool,
    OfferDraftsTool,
    ProjectOfferTool,
    WorkFolderTool,
    NoteProgressTool,
    ProposeToolTool,
    FindToolTool,
    ProposeApiTool,
    ApiToolsTool,
    ApiRunTool,
    ApiCallTool,
    GetSettingsTool,
    ProposeSettingTool,
    UseSkillTool,
    ProposeSkillTool,
    ProposeLessonTool,
    ProjectsTool,
    ProjectTool,
    ProjectMapSaveTool,
    RepoHooksSaveTool,
    DecisionNoteTool,
    DecisionsTool,
    TurnStopTool,
    TodoOfferTool,
    TodoCardsTool,
    TodoStartTool,
    TodoActTool,
    RunResultTool,
    RunHeldTool,
    SchedulesHereTool,
    ScheduleActTool,
    ServicesHereTool,
    ServiceFindTool,
    ServicesKnownTool,
  ] as const;
  readonly tools: readonly BaseTool[];
  /** 도구의 설명 · 칸 설명 (AI가 읽는 글). 코드가 아니라 설명서 파일이 기본이다 */
  readonly texts: Readonly<Record<string, ToolTextBody>> = texts;

  constructor(
    nextJobs: NextJobsTool,
    reportProgress: ReportProgressTool,
    runLive: RunLiveTool,
    chatRead: ChatReadTool,
    submitResult: SubmitResultTool,
    releaseJob: ReleaseJobTool,
    requestApproval: RequestApprovalTool,
    delegateTask: DelegateTaskTool,
    waitSubtasks: WaitSubtasksTool,
    askLead: AskLeadTool,
    replyWorker: ReplyWorkerTool,
    setPlan: SetPlanTool,
    aiLogin: AiLoginTool,
    aiLoginRefresh: AiLoginRefreshTool,
    aiSignin: AiSigninTool,
    beginUpload: BeginUploadTool,
    beginDownload: BeginDownloadTool,
    listOutputs: ListOutputsTool,
    getOutput: GetOutputTool,
    readUrl: ReadUrlTool,
    askAgent: AskAgentTool,
    stopAgent: StopAgentTool,
    chatRivals: ChatRivalsTool,
    chatOptions: ChatOptionsTool,
    pickRival: PickRivalTool,
    inbox: InboxTool,
    agentUpdates: AgentUpdatesTool,
    postUpdate: PostUpdateTool,
    setDeliver: SetDeliverTool,
    askBrief: AskBriefTool,
    offerDrafts: OfferDraftsTool,
    projectOffer: ProjectOfferTool,
    workFolder: WorkFolderTool,
    noteProgress: NoteProgressTool,
    proposeTool: ProposeToolTool,
    findTool: FindToolTool,
    proposeApi: ProposeApiTool,
    apiTools: ApiToolsTool,
    apiRun: ApiRunTool,
    apiCall: ApiCallTool,
    getSettings: GetSettingsTool,
    proposeSetting: ProposeSettingTool,
    useSkill: UseSkillTool,
    proposeSkill: ProposeSkillTool,
    proposeLesson: ProposeLessonTool,
    projects: ProjectsTool,
    project: ProjectTool,
    projectMapSave: ProjectMapSaveTool,
    repoHooksSave: RepoHooksSaveTool,
    decisionNote: DecisionNoteTool,
    decisions: DecisionsTool,
    turnStop: TurnStopTool,
    todoOffer: TodoOfferTool,
    todoCards: TodoCardsTool,
    todoStart: TodoStartTool,
    todoAct: TodoActTool,
    runResult: RunResultTool,
    runHeld: RunHeldTool,
    schedulesHere: SchedulesHereTool,
    scheduleAct: ScheduleActTool,
    servicesHere: ServicesHereTool,
    serviceFind: ServiceFindTool,
    servicesKnown: ServicesKnownTool,
  ) {
    this.tools = [
      nextJobs,
      reportProgress,
      runLive,
      chatRead,
      submitResult,
      releaseJob,
      requestApproval,
      delegateTask,
      waitSubtasks,
      askLead,
      replyWorker,
      setPlan,
      aiLogin,
      aiLoginRefresh,
      aiSignin,
      beginUpload,
      beginDownload,
      listOutputs,
      getOutput,
      readUrl,
      askAgent,
      stopAgent,
      chatRivals,
      chatOptions,
      pickRival,
      inbox,
      agentUpdates,
      postUpdate,
      setDeliver,
      askBrief,
      offerDrafts,
      projectOffer,
      workFolder,
      noteProgress,
      proposeTool,
      findTool,
      proposeApi,
      apiTools,
      apiRun,
      apiCall,
      getSettings,
      proposeSetting,
      useSkill,
      proposeSkill,
      proposeLesson,
      projects,
      project,
      projectMapSave,
      repoHooksSave,
      decisionNote,
      decisions,
      turnStop,
      todoOffer,
      todoCards,
      todoStart,
      todoAct,
      runResult,
      runHeld,
      schedulesHere,
      scheduleAct,
      servicesHere,
      serviceFind,
      servicesKnown,
    ];
  }
}
