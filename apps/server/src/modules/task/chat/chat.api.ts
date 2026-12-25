import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { type Actor, CurrentActor, type HttpResponse, VersionInput } from '../../platform';
import {
  ArrangeChatInput,
  ChatIdInput,
  CreateChatInput,
  ListChatsInput,
  SendChatInput,
  TuneChatInput,
} from './chat.input';
import { ChatQuery } from './chat.query';
import { ChatService } from './chat.service';
import type { ChatDetailView, ChatListView, ChatView } from './chat.view';
import { ChatPauseService } from './chat-pause.service';
import { ChatTrashQuery } from './chat-trash.query';
import type { ChatTrashView } from './chat-trash.view';
import { ProjectOfferService } from './project-offer.service';
import { RunLiveQuery } from './run-live.query';

// 대화 (콘솔 운영 › 대화). 읽기는 팀 전체, 쓰기는 자기 대화만 (Service · Query 첫 줄에서 확인).
// 답을 멈추려면 회차 작업을 취소하고(api/tasks/:id/cancel), 결재는 api/approvals/:id/decide로 정한다.
// 휴지통 (2026-11-19 휴지통 A): GET trash, POST :id/trash { version }(멈추고 넣는다), POST :id/restore { version }
@Controller('api/chats')
export class ChatController {
  constructor(
    private readonly query: ChatQuery,
    private readonly service: ChatService,
    private readonly trashes: ChatTrashQuery,
    private readonly pauses: ChatPauseService,
    private readonly projects: ProjectOfferService,
    private readonly lives: RunLiveQuery,
  ) {}

  @Get()
  list(@CurrentActor() actor: Actor, @Query() query: unknown): Promise<ChatListView> {
    return this.query.list(actor, ListChatsInput.from(query));
  }

  @Get('trash')
  trash(@CurrentActor() actor: Actor): Promise<ChatTrashView> {
    return this.trashes.trash(actor);
  }

  /**
   * 실시간 보기 (SSE, 2026-12-10): 대화에서 도는 일마다 쓰는 중인 답 · 생각 · 하는 일 (사건 live).
   * 압축 · 앞단 버퍼가 모아 두지 않게 no-transform (API설계 6장). 끊기면 흘려보내기를 멈춘다
   */
  @Get(':id/live')
  async live(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Res({ passthrough: true }) res: HttpResponse,
  ): Promise<StreamableFile> {
    const events = (await this.lives.stream(actor, ChatIdInput.from(id))).readable();
    res.setHeader('Cache-Control', 'no-store, no-transform');
    res.setHeader('X-Accel-Buffering', 'no');
    res.on('close', () => events.destroy());
    return new StreamableFile(events, { type: 'text/event-stream; charset=utf-8' });
  }

  @Get(':id')
  get(@CurrentActor() actor: Actor, @Param('id') id: string): Promise<ChatDetailView> {
    return this.query.get(actor, ChatIdInput.from(id));
  }

  @Post()
  async create(@CurrentActor() actor: Actor, @Body() body: unknown): Promise<ChatView> {
    return (await this.service.create(actor, CreateChatInput.from(body))).view();
  }

  @Post(':id/messages')
  async send(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ChatView> {
    return (await this.service.send(actor, SendChatInput.from(id, body))).view();
  }

  /** 도는 회차를 멈추고 지시를 바꾼다 (H4h). 끝난 대화면 보통 메시지처럼 새 회차 */
  @Post(':id/redirect')
  async redirect(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ChatView> {
    return (await this.service.send(actor, SendChatInput.from(id, body, true))).view();
  }

  /** 대화의 모델 · 생각 강도 (2026-11-15 B). 비우면 상대 에이전트의 설정 */
  @Patch(':id')
  async tune(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ChatView> {
    return (await this.service.tune(actor, TuneChatInput.from(id, body))).view();
  }

  /** 대화 관리 (Moida 2 S6): 이름 바꾸기 · 고정 */
  @Patch(':id/arrange')
  async arrange(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ChatView> {
    return (await this.service.arrange(actor, ArrangeChatInput.from(id, body))).view();
  }

  /** 멈추기 (2차 2단계): 도는 일 · 기다리는 결재 · 결과 카드를 모두 취소한다 */
  @Post(':id/stop')
  @HttpCode(200)
  async stop(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ChatView> {
    return (await this.service.stop(actor, VersionInput.from(id, body))).view();
  }

  /** 중간에 멈추기 (2026-12-09): 도는 일을 세우고 빌려주지 않는다. 일과 결재는 그대로 둔다 */
  @Post(':id/pause')
  @HttpCode(200)
  async pause(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ChatView> {
    return (await this.pauses.pause(actor, VersionInput.from(id, body))).view();
  }

  /** 이어서 하기: 멈춘 일을 대기열로 돌린다. 요청 시간이 지나 끝났으면 409 */
  @Post(':id/resume')
  @HttpCode(200)
  async resume(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ChatView> {
    return (await this.pauses.resume(actor, VersionInput.from(id, body))).view();
  }

  /** 프로젝트로 열기 (2026-12-09): 대화의 이름으로 프로젝트를 열어 묶는다. 이미 열었으면 그대로 */
  @Post(':id/project')
  @HttpCode(200)
  async openProject(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ChatView> {
    return (await this.projects.open(actor, VersionInput.from(id, body))).view();
  }

  @Post(':id/trash')
  @HttpCode(200)
  async trashOne(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ChatView> {
    return (await this.service.trash(actor, VersionInput.from(id, body))).view();
  }

  @Post(':id/restore')
  @HttpCode(200)
  async restore(
    @CurrentActor() actor: Actor,
    @Param('id') id: string,
    @Body() body: unknown,
  ): Promise<ChatView> {
    return (await this.service.restore(actor, VersionInput.from(id, body))).view();
  }
}
