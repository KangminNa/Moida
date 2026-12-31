import { BaseRequest, type RequestFields } from '../../platform';
import { TaskRefs } from '../task/task-refs.policy';
import { CHAT_KIND, type ChatKind } from '../task.tables';
import { Chat } from './chat';
import { PHOTOS_ONLY } from './chat.input';
import { type RivalWish, rivalsOf } from './chat-rival.input';

/**
 * MCP ask_agent { request_id, message, chat_id?, goal?, project?, deliver?, redirect?, images?, model?, effort? }: 기기가 서버 팀(대표)에 메시지를 보낸다.
 * chat_id가 없으면 새 대화(goal · project), 있으면 그 기기가 연 대화에 이어서. 예전 스킬이 보내는 agent · choice는 읽지 않는다
 */
export class AskAgentInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly message: string,
    readonly chatId: string | null,
    readonly goal: string | null,
    /** git 주소 그대로 (ChatProject가 맞춘다) */
    readonly project: string | null,
    readonly deliver: string | null,
    /** 보낸 뒤 답을 기다릴 초 (0~25, 2026-11-27). 0이면 기다리지 않는다 */
    readonly waitSeconds: number,
    /** 도는 회차를 멈추고 이 말로 지시를 바꾼다 (H4h). 새 대화면 뜻 없음 */
    readonly redirect: boolean,
    /** 새 대화의 작업 폴더와 그 사본에서 할지 (A2). Moida 앱의 기기만 */
    readonly workDir: string | null,
    readonly copy: boolean,
    /** 맡긴 사람의 도구 (A2) */
    readonly from: AskedFrom | null,
    /** 코드 작업인가 데스크톱 작업인가 (허브.md 5d-2). Moida 앱이 적는다 */
    readonly kind: ChatKind | null,
    /** 첫 회차를 후보 여럿에게 (O4b). Moida 앱에서 사람이 고른 것만 */
    readonly rivals: readonly RivalWish[],
    /** 붙인 사진 (POST api/outputs/photos로 올린 id). 있으면 말은 비워도 된다 */
    readonly images: readonly string[],
    /** 이 대화의 모델 · 생각 정도를 이 말부터 바꾼다. 빈 글은 에이전트의 설정. null이면 그대로 */
    readonly tuning: { readonly model: string; readonly effort: string } | null,
  ) {
    super();
  }

  static readonly WAIT_MAX = 25;
  static readonly FROM = ['claude_code', 'codex'] as const;

  static from(raw: unknown): AskAgentInput {
    const body = (raw ?? {}) as Record<string, unknown>;
    return BaseRequest.read(raw, (f) => {
      const images = AskAgentInput.imagesOf(f);
      const blank = images.length > 0 && !f.optionalText('message', Chat.MESSAGE_MAX)?.trim();
      return new AskAgentInput(
        f.requestId('request_id'),
        blank ? PHOTOS_ONLY : f.text('message', Chat.MESSAGE_MAX),
        body.chat_id === undefined || body.chat_id === null ? null : f.uuid('chat_id'),
        f.optionalText('goal', Chat.GOAL_MAX),
        f.optionalText('project', 400),
        f.optionalText('deliver', 20),
        f.optionalInteger('wait_seconds', 0, AskAgentInput.WAIT_MAX) ?? 0,
        f.optionalBoolean('redirect'),
        ...AskAgentInput.placeOf(f, body),
        images,
        AskAgentInput.tuningOf(f, body),
      );
    });
  }

  private static imagesOf(f: RequestFields): readonly string[] {
    return f.optionalNestedList('images', TaskRefs.PHOTOS_MAX).map((i) => i.uuid('id'));
  }

  /** 둘은 함께 정한다: 하나만 오면 다른 하나는 에이전트의 설정 */
  private static tuningOf(f: RequestFields, body: Record<string, unknown>) {
    if (body.model === undefined && body.effort === undefined) return null;
    const read = (name: string, max: number) => f.optionalText(name, max)?.trim() ?? '';
    return { model: read('model', 80), effort: read('effort', 20) };
  }

  /** 폴더 · 사본 · 도구 · 종류는 대화를 열 때만 정한다 */
  private static placeOf(
    f: RequestFields,
    body: Record<string, unknown>,
  ): [string | null, boolean, AskedFrom | null, ChatKind | null, readonly RivalWish[]] {
    for (const name of ['work_dir', 'copy', 'from', 'kind', 'rivals'])
      if (body.chat_id && body[name]) f.reject(name, '새 대화를 열 때만 정해요');
    const from = f.optionalText('from', 20);
    const known = AskAgentInput.FROM.find((tool) => tool === from) ?? null;
    if (from !== null && known === null) f.reject('from', 'claude_code · codex 중 하나예요');
    const wish = f.optionalText('kind', 20);
    const kind = CHAT_KIND.find((k) => k === wish) ?? null;
    if (wish !== null && kind === null) f.reject('kind', 'code · desktop 중 하나예요');
    const dir = f.optionalText('work_dir', 600);
    return [dir, f.optionalBoolean('copy'), known, kind, rivalsOf(f)];
  }
}
type AskedFrom = (typeof AskAgentInput.FROM)[number];

/** MCP stop_agent { chat_id } */
export class StopAgentInput extends BaseRequest {
  private constructor(readonly chatId: string) {
    super();
  }

  static from(raw: unknown): StopAgentInput {
    return BaseRequest.read(raw, (f) => new StopAgentInput(f.uuid('chat_id')));
  }
}

/** MCP chat_options { chat_id? } */
export class ChatOptionsInput extends BaseRequest {
  private constructor(readonly chatId: string | null) {
    super();
  }

  static from(raw: unknown): ChatOptionsInput {
    return BaseRequest.read(raw, (f) => new ChatOptionsInput(f.optionalUuid('chat_id')));
  }
}
