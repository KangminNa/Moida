import {
  BaseEntity,
  Conflict,
  DomainEvent,
  NotFound,
  RuleViolation,
  TableEntity,
} from '../../platform';
import type { Agent } from '../agent/agent';
import { AgentRuntime } from '../agent/agent-runtime.policy';
import { Task } from '../task/task';
import { TaskKinds } from '../task/task-kinds';
import { TaskRefs } from '../task/task-refs.policy';
import type { ChatNew, ChatRow, ChatUpdateKind, ChatUpdateNew, TaskNew } from '../task.tables';
import { ChatView } from './chat.view';
import { ChatHistory, type ChatTurnExtra, type ChatTurnRow } from './chat-history.policy';
import { type ChatCopy, type ChatOpening, ChatPlace } from './chat-place.policy';
import { ChatRequest, type ReplySaid } from './chat-request.policy';
import { type ChatSaid, ChatUpdates, type SayData, type SettledLine } from './chat-update.policy';
import { TurnDeliver } from './turn-deliver.policy';

// 대화 하나 (task.chats, 기획서 결정 2026-11-14). 관리자와 바로 아래 에이전트 하나가 채팅처럼 주고받는다.
// 서버 본체에는 AI가 없어서 메시지 하나 = 상대에게 맡기는 작업 하나다 (회차, request_id chat:<대화>:<회차>).
// 이 줄은 머리(상대 · 제목 · 회차 수)만 든다: 메시지는 작업의 지시, 답은 작업의 결과라 두 벌로 두지 않는다.
// 앞 대화는 회차 작업의 payload.chat.history에 자료로 싣는다. read_url의 기준(주인의 글)은 그대로 이번 메시지뿐이다.
// 2차 1-1: 회차가 끝나지 않았을 때 보낸 말은 소식 한 줄이 되고 (append), 도는 AI가 듣는다 (ChatSays). 듣지 못하면 상대가 따로 답하는 작업 하나 (reply).
// O-2 (2026-11-18): 상대는 늘 공간의 대표(Agent.lead). 열고(첫 메시지는 pending) 바로 대표가 맡는다 (assign).
// O-2 전에 배정을 기다리던 대화(pending)는 다음 말에서 대표가 맡는다 (ChatService).
// 대화의 소식(task.chat_updates, 추가만)은 이 엔티티를 거쳐 쌓인다 (ChatRepository.saveParts)
export class Chat extends TableEntity<ChatRow, ChatNew> {
  /** 화면이 대화 목록 · 대화를 다시 읽는다 (받는 모듈은 없다) */
  static readonly CHANGED = 'task.chat.changed';
  /** 회차의 답이 왔다: 알림 (TaskNotices, 2차 1-5) */
  static readonly ANSWERED = 'task.chat.answered';
  static readonly TITLE_MAX = 80;
  /** 서버가 연 회차의 화면용 한 줄 (O-3, payload.chat.note) */
  static readonly NOTE_MAX = 160;
  static readonly MESSAGE_MAX = 8000;
  static readonly GOAL_MAX = 300;
  /** 회차 작업의 제목 (작업 메뉴에서 대화의 일인지 알아보게) */
  private static readonly TASK_TITLE = 60;
  /** 이번에 쌓을 소식 (saveParts가 넣는다) */
  private added: ChatUpdateNew[] = [];

  /**
   * 새 대화: 상대 없이 열고 첫 메시지를 pending에 둔다. 같은 트랜잭션에서 대표가 맡는다 (assign, O-2).
   * opening: device_id(기기 MCP ask_agent가 연 대화면 그 기기), goal(목표 한 줄), project(맞춘 git 주소, ChatProject),
   * deliver(받을 것, ChatResult.deliverOf), pending_refs(첫 메시지의 참조, 2026-11-15 B),
   * project_id(대화의 프로젝트, docs/운영.md 13.2), target_hub_id(허브 앱이 연 대화면 그 컴퓨터, T7)
   */
  static open(
    spaceId: string,
    requestId: string,
    message: string,
    now: Date,
    opening: ChatOpening = {},
  ): Chat {
    const text = message.trim();
    if (!text) throw new RuleViolation('메시지를 적어요');
    return new Chat(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        agent_id: null,
        pending: text,
        title: ChatHistory.firstLine(text, Chat.TITLE_MAX),
        turns: 0,
        request_id: requestId,
        ...opening,
        goal: opening.goal?.trim() || null,
        created_at: now,
        updated_at: now,
      },
      true,
    );
  }

  static restore(row: ChatRow): Chat {
    return new Chat(row);
  }

  get spaceId(): string {
    return this.row.space_id;
  }

  /** 대화를 연 팀원 (O5a). null이면 관리자 */
  get ownerId(): string | null {
    return this.row.owner_id;
  }

  /** 맡은 에이전트 (대표). 맡기 전(O-2 전에 배정을 기다리던 대화)이면 null */
  get agentId(): string | null {
    return this.row.agent_id;
  }

  /** 맡은 에이전트. 맡기 전이면 RuleViolation (회차 · 카드는 맡은 대화에만 생긴다) */
  get partnerId(): string {
    if (this.row.agent_id === null) throw new RuleViolation('아직 맡은 에이전트가 없어요');
    return this.row.agent_id;
  }

  get turns(): number {
    return this.row.turns;
  }

  get goal(): string | null {
    return this.row.goal;
  }

  /** 멈춤 기준 (L3): all 판단마다 · confirm 확인 필요 판단만(기본) · end 끝에서만 (DecisionNote.stops) */
  get stopMode(): ChatRow['stop_mode'] {
    return this.row.stop_mode;
  }

  /** 멈춤 기준을 바꾼다 (값 목록은 입력이 거른다). 바꾸면 tune과 함께 저장된다 */
  stopAt(mode: ChatRow['stop_mode']): void {
    this.put('stop_mode', mode);
  }

  /**
   * 대화 관리 (Moida 2 S6): 이름 바꾸기(앞뒤 공백을 빼고, 비면 RuleViolation) · 고정(고정한 대화는 목록 맨 위). null은 그대로.
   * 이미 고정한 대화를 다시 고정하면 고정한 때를 바꾸지 않는다
   */
  arrange(title: string | null, pinned: boolean | null, now: Date): void {
    if (title !== null && !title.trim()) throw new RuleViolation('이름을 적어요');
    if (title !== null) this.put('title', title.trim().slice(0, Chat.TITLE_MAX));
    if (pinned !== null && pinned !== (this.row.pinned_at !== null))
      this.put('pinned_at', pinned ? now : null);
    this.changed();
  }

  /** 대화의 프로젝트 (없으면 null: 대화는 프로젝트 없이 시작한다, 2026-12-09) */
  get projectId(): string | null {
    return this.row.project_id ?? null;
  }

  /**
   * 프로젝트로 열기 (2026-12-09): 프로젝트 없는 대화에 새 프로젝트를 묶는다. 한 번만이고 이미 묶였으면 Conflict.
   */
  linkProject(projectId: string, now: Date): void {
    if (this.row.project_id) throw new Conflict('이미 프로젝트로 연 대화예요');
    this.put('project_id', projectId);
    this.touch(now);
  }

  /** 받을 것 (비우면 대화 답) */
  get deliver(): string | null {
    return this.row.deliver;
  }

  /**
   * 보내는 쪽이 이 대화에 말할 수 있는가. 관리자(deviceId null)는 모든 대화에, 기기는 자기가 연 대화에만:
   * 앱이 멈출 때는 그 컴퓨터(hubId)를 향한 대화도 자기 것이다. 관리자의 대화를 이어 쓰면 앞 대화(비공개일 수 있다)가 그 기기의 회차에 실린다. 남의 대화는 없는 것처럼 (404)
   */
  assertSender(deviceId: string | null, hubId: string | null = null): void {
    const here = hubId !== null && this.row.target_hub_id === hubId;
    if (this.trashed || (deviceId !== null && this.row.device_id !== deviceId && !here))
      throw new NotFound('대화를 찾을 수 없어요');
  }

  /** 휴지통에 있는가 (2026-11-19 휴지통 A). 휴지통의 대화에는 보내지 못하고(assertSender) 서버도 회차를 열지 않는다 */
  get trashed(): boolean {
    return this.row.deleted_at !== null;
  }

  /** 휴지통으로 넣거나(now) 꺼낸다(null). 회차 작업 · 결과물 · 소식은 그대로 남는다 (원칙 2) */
  trash(now: Date | null): void {
    this.put('deleted_at', now);
    this.changed();
  }

  /**
   * 메시지 하나 → 상대에게 맡기는 작업 하나 (다음 회차). previous는 앞 회차 작업들 (오래된 것부터).
   * 앞 회차가 끝나지 않았으면 Conflict: 채팅처럼 한 번에 하나씩 주고받는다 (답을 보고 다음 말을 한다).
   * 기기가 보낸 메시지(deviceId)는 관리자가 쓴 글이 아니라 그 기기의 AI가 쓴 글일 수 있다: payload에 via: device를 남겨
   * read_url의 기준(관리자의 지시)에 넣지 않는다 (WebQuery.ownerText)
   */
  send(
    agent: Agent,
    requestId: string,
    message: string,
    previous: readonly ChatTurnRow[],
    now: Date,
    /**
     * deviceId: 기기가 보냈으면, fix: 서버가 다시 맡기는 회차, fixBy: 다시 맡긴 까닭(검토 반영 · 승인 뒤 이어서),
     * note · deliver: 서버가 연 회차의 화면용 한 줄과 앞 회차의 받을 것 (O-3), refs: 이 회차의 참조 (TaskRefs)
     */
    extra: ChatTurnExtra = {},
  ): Task {
    const refs = extra.refs ?? TaskRefs.of(null);
    this.assertPartner(agent);
    if (ChatHistory.waiting(previous.at(-1)))
      throw new Conflict('답을 기다리는 중이에요. 답이 오거나 취소한 뒤에 보내요');
    const text = message.trim();
    if (!text) throw new RuleViolation('메시지를 적어요');
    const turn = this.row.turns + 1;
    this.put('turns', turn);
    this.touch(now);
    return this.task(
      ChatRequest.turn(this.id, turn),
      {
        agent_id: agent.id,
        title: `대화 · ${ChatHistory.firstLine(extra.note ?? text, Chat.TASK_TITLE)}`,
        instruction: text,
        payload: {
          chat: ChatRequest.sent(this.row, turn, requestId, ChatHistory.of(previous), extra),
          ...refs.payload,
          ...(extra.plan ? { plan: extra.plan } : {}),
          ...AgentRuntime.turnPayload(agent.tool, this.row.model, this.row.effort),
        },
      },
      now,
    );
  }

  /**
   * 일할 컴퓨터 (T3 2026-12-18)와 작업 폴더 (L1 2026-12-20). undefined는 그대로, hubId null이면 이 서버.
   * 폴더는 그 컴퓨터의 것이라 컴퓨터를 바꾸면 비운다. copy면 그 폴더의 사본에서 일한다 (O2, 새 대화에만. 폴더를 다시 고르면 원본으로). 허브 · 권한은 hub의 표라 ChatFolderQuery가 먼저 본다
   */
  aimAt(
    hubId: string | null | undefined,
    workDir: string | null | undefined,
    now: Date,
    copy: ChatCopy | null = null,
  ): void {
    const next = ChatPlace.aim(this.row, hubId, workDir, copy);
    for (const column of ChatPlace.COLUMNS) this.put(column, next[column]);
    this.touch(now);
    if (copy !== null) this.announce('task.workspace.asked', ChatPlace.asked(next, copy));
  }

  /** 사본이 준비됐거나(path) 사라졌다(null). 이 대화가 지금 쓰는 사본이 아니거나 그대로면 false */
  workAt(workspaceId: string, path: string | null, now: Date): boolean {
    if (this.row.workspace_id !== workspaceId || path === (this.row.work_path ?? null))
      return false;
    this.put('work_path', path);
    this.touch(now);
    return true;
  }

  /** 이 대화의 일이 도는 폴더 (일의 payload에 싣는 모양) */
  get place(): ReturnType<typeof ChatPlace.of> {
    return ChatPlace.of(this.row);
  }

  /** 이 대화에 정한 모델 · 생각 강도. 빈 글은 대표의 설정 */
  get tuning(): { model: string; effort: string } {
    return { model: this.row.model ?? '', effort: this.row.effort ?? '' };
  }

  /**
   * 대화의 모델 · 생각 강도 (2026-11-15 B). 비우면 대표의 설정. tool: 대표의 AI 도구 (강도는 그 도구가 받는 것만).
   * 상대의 회차에만 쓴다 (팀원은 각자의 설정)
   */
  tune(model: string | null, effort: string | null, tool: string, now: Date): void {
    const checked = AgentRuntime.effort(effort ?? '');
    AgentRuntime.assertFits(tool, checked);
    this.put('model', AgentRuntime.model(model ?? '') || null);
    this.put('effort', checked || null);
    this.touch(now);
  }

  /**
   * 같은 상대에게 다시 맡긴다 (서버가 연다). 받을 것이 결과에 없으면(2차 2단계, 틀 result-check) 까닭 없이,
   * 검토가 고칠 것을 남겼으면(검증 고리 V, 틀 result-fix) fixBy 'review', 대표가 이어서 하자고 한 설정 바꾸기가 적용되면
   * (O-2, 틀 setting-continue, continueAfter) fixBy 'setting'. message는 그 틀로 채운 글이고
   * 관리자의 글이 아니라서 payload.chat.fix로 표시한다 (화면이 "검사" · "검토 반영" · "승인 뒤 이어서"로 보인다).
   * note는 화면 · 작업 제목에 보일 한 줄(지시문 틀 원문 대신, O-3). 앞 회차의 받을 것을 물려받는다 (TurnDeliver)
   */
  fix(
    agent: Agent,
    message: string,
    previous: readonly ChatTurnRow[],
    now: Date,
    { by, note }: { by?: string; note: string },
  ) {
    // 앞 회차의 받을 것과 설계를 물려받는다 (설계는 2026-12-08: 방법을 바꿀 때만 set_plan으로 다시 세운다)
    const extra = { fix: true, fixBy: by, note, ...TurnDeliver.carry(previous.at(-1)?.payload) };
    return this.send(agent, `fix:${this.row.turns + 1}`, message, previous, now, extra);
  }

  /**
   * 회차의 결과를 결재 전에 검토자(다른 AI 도구의 에이전트)가 본다 (검토자 짝, 2차 2단계). 회차마다 하나 (request_id).
   * instruction은 지시문 틀 result-review로 채운 글. 답은 소식(review)과 결과 카드에 실린다 (검토 루프 2단계, ReviewLoop).
   */
  review(by: Agent, instruction: string, now: Date): Task {
    return this.check(false, by, instruction, now);
  }

  /**
   * 대표 확인 (2026-11-29 전달 전 검토 3단계, ReviewLoop): 기계 검사 · 검토자를 지난 회차의 결과를 대표가 완료 조건마다 본다.
   * 회차마다 하나 (…:accept). 검토처럼 review: true라 맡기지 못하고 회차의 받을 것 · 질문 규칙에 들지 않는다. instruction은 틀 result-accept
   */
  finalCheck(lead: Agent, instruction: string, now: Date): Task {
    return this.check(true, lead, instruction, now);
  }

  /** 검토 · 대표 확인 작업 하나: review: true라 맡기지 못하고 회차의 받을 것 · 질문 규칙에 들지 않는다 */
  private check(accept: boolean, agent: Agent, instruction: string, now: Date): Task {
    const turn = this.row.turns;
    const requestId = accept
      ? ChatRequest.accept(this.id, turn)
      : ChatRequest.review(this.id, turn);
    const label = accept ? '대표 확인' : '검토';
    const chat = { chatId: this.id, turn, review: true, ...(accept ? { accept: true } : {}) };
    const title = `${label} · ${ChatHistory.firstLine(this.row.title, Chat.TASK_TITLE)}`;
    return this.task(requestId, { agent_id: agent.id, title, instruction, payload: { chat } }, now);
  }

  /**
   * 끝나지 않은 회차의 작업(taskId)에 말을 더한다: 소식 한 줄. 누가 듣는지는 data에 (ChatSays).
   * appended: 이 회차에 이미 더한 수 (회차마다 APPEND_MAX개)
   */
  append(agent: Agent, taskId: string, text: string, appended: number, data: SayData, now: Date) {
    this.assertPartner(agent);
    ChatUpdates.assertAppend(appended, text);
    this.note(ChatUpdates.APPENDED, text, taskId, null, now, data);
    this.touch(now);
  }

  /**
   * 도는 AI가 듣지 못하는 말에 대표가 따로 답하는 작업 (…:reply:<n>). 회차는 그대로 두어 팀은 하던 일을 계속한다.
   * 그 말이 새 일이면 대표는 이 작업에서 바로 팀에 맡긴다 (병렬, 2026-11-20)
   */
  reply(agentId: string | null, said: ReplySaid, previous: readonly ChatTurnRow[], now: Date) {
    const { turn, nth, text } = said;
    const chat = ChatRequest.reply(this.id, said, ChatHistory.of(previous));
    const title = `대화 · ${ChatHistory.firstLine(text, Chat.TASK_TITLE)}`;
    const fields = { agent_id: agentId, title, instruction: text };
    const payload = { chat, ...said.refs.payload };
    return this.task(
      `${ChatRequest.turn(this.id, turn)}:reply:${nth}`,
      { ...fields, payload },
      now,
    );
  }

  /**
   * 대표가 맡는다 (O-2): 맡기 전의 첫 메시지로 첫 회차를 연다. 새 대화는 열 때 바로,
   * O-2 전에 배정을 기다리던 대화는 다음 말에서 (그 말은 첫 회차에 덧붙인 말이 된다)
   */
  assign(lead: Agent, now: Date, extra: ChatTurnExtra = {}): Task {
    const message = this.row.pending;
    if (this.row.agent_id !== null || message === null) throw new Conflict('이미 맡은 대화예요');
    // 맡기 전 첫 메시지의 참조는 첫 회차로 옮긴다
    const refs = TaskRefs.of({ refs: this.row.pending_refs });
    this.put('agent_id', lead.id);
    this.put('pending', null);
    this.put('pending_refs', null);
    return this.send(lead, this.row.request_id, message, [], now, {
      deviceId: this.row.device_id,
      refs,
      ...extra,
    });
  }

  /**
   * 승인 뒤 이어서 (O-2): 대표가 continue로 올린 설정 바꾸기가 적용되어 turn회차의 일이 끝났다. 그 회차가 아직 마지막이고
   * 도는 회차가 없으면 대표에게 다시 맡긴다 (message는 틀 setting-continue로 채운 글). 아니면 null (관리자가 그사이 다음 말을 했다)
   */
  continueAfter(
    lead: Agent,
    turn: number,
    { message, note }: { message: string; note: string },
    previous: readonly ChatTurnRow[],
    now: Date,
  ): Task | null {
    if (turn !== this.row.turns || ChatHistory.waiting(previous.at(-1))) return null;
    return this.fix(lead, message, previous, now, { by: 'setting', note });
  }

  /**
   * 끝난 작업의 소식 (ChatUpdateService). 회차의 최종 답이면 알림 이벤트도 (답은 앞부분만).
   * 관리자에게 돌아가는 말(최종 답 · 덧붙인 말의 답 · 회차 실패, said)은 task.chat.said로도 (메신저 패키지가 받는다, 2026-11-23)
   */
  settled({ kind, text, said }: SettledLine, taskId: string, agentId: string | null, now: Date) {
    this.note(kind, text, taskId, agentId, now);
    // 알림은 관리자의 것이라 팀원의 대화(O5a)는 알리지 않는다
    if (!this.ownerId && (kind === ChatUpdates.FINAL || kind === ChatUpdates.QUESTION))
      this.announce(Chat.ANSWERED, { text: text.slice(0, 300) });
    if (said !== undefined) this.announce('task.chat.said', { kind, taskId, ...said });
  }

  /** 소식 한 줄을 남긴다 (끝난 작업 · post_update · 덧붙인 말). 저장할 때 함께 쌓인다 */
  note(
    kind: ChatUpdateKind,
    text: string,
    taskId: string | null,
    agentId: string | null,
    now: Date,
    data: Record<string, unknown> | null = null,
  ): void {
    this.added.push(ChatUpdates.line(this, kind, text, taskId, agentId, now, data));
  }

  /** 에이전트가 일하는 도중에 남기는 소식 (MCP post_update). posted: 그 작업이 이미 남긴 수 */
  post(kind: string, said: ChatSaid, taskId: string, agentId: string, posted: number, now: Date) {
    ChatUpdates.assertPostable(kind, posted);
    this.added.push(ChatUpdates.line(this, kind, said.text, taskId, agentId, now, said.data));
  }

  /** 저장할 새 소식 (Repository가 부른다) */
  get addedUpdates(): readonly ChatUpdateNew[] {
    return this.added;
  }

  view(): ChatView {
    return new ChatView(this.row);
  }

  /** 이 대화의 상대: 공간의 대표, 멈추지 않은 것 (지운 에이전트는 불러올 때 이미 없다). 맡기(assign)도 send에서 본다 */
  private assertPartner(agent: Agent): void {
    if (agent.id !== this.row.agent_id) throw new RuleViolation('이 대화의 상대가 아니에요');
    if (!agent.lead) throw new RuleViolation(`대표와만 대화해요: ${agent.name}은(는) 팀이에요`);
    if (agent.paused) throw new RuleViolation('대표를 멈췄어요 (설정 › AI에서 다시 시작해요)');
  }

  private touch(now: Date): void {
    this.put('updated_at', now);
    this.changed();
  }

  private announce(name: string, data: Readonly<Record<string, unknown>>): void {
    this.record(
      new DomainEvent(name, 1, this.row.space_id, {
        chatId: this.id,
        title: this.row.title,
        ...data,
      }),
    );
  }

  private changed(): void {
    this.announce(Chat.CHANGED, { turns: this.row.turns });
  }

  /** 대화의 일 하나 (회차 · 덧붙인 말의 답 · 검토): 관리자가 기다리는 일이라 대기열에서 먼저 (ChatRequest.PRIORITY) */
  private task(requestId: string, fields: Omit<TaskNew, 'id' | 'space_id' | 'kind'>, now: Date) {
    const order = {
      kind: Task.GENERAL,
      priority: ChatRequest.PRIORITY,
      runs_on: TaskKinds.runsOnOf(Task.GENERAL, this.row.target_hub_id),
    };
    return Task.open(this.row.space_id, requestId, { ...fields, ...order }, now);
  }
}
