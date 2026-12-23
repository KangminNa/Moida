import { BaseRequest, type RequestFields, ValueList } from '../../platform';
import { type RefPick, type ScreenArea, TaskRefs } from '../task/task-refs.policy';
import { CHAT_STOP_MODE, type ChatStopMode } from '../task.tables';
import { Chat } from './chat';
import { ChatNotes, type CodeNote } from './chat-notes.policy';
import type { CopyWish } from './chat-place.policy';
import { ChatRival } from './chat-rival.policy';
import { type Takeover, TakeoverInput } from './chat-takeover.input';

// 대화 입력의 모양. 뜻(상대가 대표인지, 덧붙인 말의 한도)은 Chat이 검사한다.

/**
 * 메시지의 참조 (refs, 2026-11-15 B): [{ kind, id }] (보관함: post · page · output · link)
 * 또는 [{ kind: 'url', url, browser? }] (http · https 주소, browser면 서버 브라우저로 연다),
 * [{ kind: 'screen', siteId, tab, url, area? }] (이 화면, B3 2026-12-05 · 가리키기 U4b 2026-12-07). 모양만 보고 뜻은 TaskRefs.resolve가
 */
function refsOf(f: RequestFields, body: Record<string, unknown>): readonly RefPick[] {
  if (body.refs === undefined || body.refs === null) return [];
  const raw = Array.isArray(body.refs) ? (body.refs as Record<string, unknown>[]) : [];
  return f.nestedList('refs', TaskRefs.MAX).map((r, i) => {
    const kind = r.text('kind', 20);
    if (kind === TaskRefs.SCREEN) {
      // 이 화면 (B3): browser-tabs가 정한 사이트 · 그 탭 · 탭의 주소
      const url = r.text('url', 2000);
      if (url && !/^https?:\/\//i.test(url)) r.reject('url', 'http · https 주소예요');
      const tab = r.text('tab', 64);
      if (tab && !/^[A-Za-z0-9]{1,64}$/.test(tab)) r.reject('tab', '맞지 않는 탭 id예요');
      const area = areaOf(r.optionalRecord('area'));
      if (area === false) r.reject('area', 'x · y · w · h가 0~1 안의 영역이어야 해요');
      return { kind, id: r.uuid('siteId'), url, browser: true, tab, area: area || null };
    }
    if (kind === TaskRefs.SESSION) {
      // 지난 세션 (C4a): 세션 id와 회차(없으면 세션 전체), 칩에 보인 제목
      return {
        kind,
        id: r.uuid('id'),
        url: null,
        browser: false,
        n: r.optionalInteger('n', 1, 2_147_483_647),
        title: (r.optionalText('title', 200) ?? '').trim(),
      };
    }
    if (kind === TaskRefs.URL) {
      const url = r.text('url', 2000);
      if (url && !/^https?:\/\//i.test(url)) r.reject('url', 'http · https 주소예요');
      return { kind, id: null, url, browser: raw[i]?.browser === true };
    }
    if (kind && !TaskRefs.KINDS.includes(kind))
      r.reject('kind', `${TaskRefs.KINDS.join(' · ')} · url · screen · session 중 하나예요`);
    return { kind, id: r.uuid('id'), url: null, browser: false };
  });
}

/**
 * 가리킨 영역 (콘솔 U4b, docs/브라우저.md 12장): 화면 크기에 대한 비율 0~1. 비었으면 null, 모양이 틀리면 false.
 * 자른 그림은 오지 않는다 (좌표만)
 */
function areaOf(raw: Readonly<Record<string, unknown>>): ScreenArea | null | false {
  if (Object.keys(raw).length === 0) return null;
  const [x, y, w, h] = (['x', 'y', 'w', 'h'] as const).map((k) => raw[k]);
  const nums = [x, y, w, h].filter((n): n is number => typeof n === 'number' && Number.isFinite(n));
  if (nums.length !== 4) return false;
  const [ax, ay, aw, ah] = nums as [number, number, number, number];
  if (ax < 0 || ay < 0 || aw <= 0 || ah <= 0 || ax + aw > 1.0001 || ay + ah > 1.0001) return false;
  const round = (n: number) => Math.round(n * 1000) / 1000;
  return { x: round(ax), y: round(ay), w: round(aw), h: round(ah) };
}

/** 일할 컴퓨터: "server"면 null(이 서버), 허브 id(UUID)면 그 id, 주지 않으면 undefined (T3 · C2) */
function targetOf(f: RequestFields, given: string | null): string | null | undefined {
  if (given === null) return undefined;
  if (given === 'server') return null;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(given))
    return given.toLowerCase();
  f.reject('target', '"server"나 컴퓨터 id여야 해요');
  return undefined;
}

/** 작업 폴더 (L1): 주지 않으면 undefined, null · 빈 글이면 null(폴더 없음), 글자면 그 경로 (다듬기는 서비스가 HubFolders로) */
function workDirOf(f: RequestFields, body: Record<string, unknown>): string | null | undefined {
  if (body.workDir === undefined) return undefined;
  if (body.workDir === null) return null;
  return f.optionalText('workDir', 600);
}

/** 사본 (O2): 시작할 브랜치 · 새 브랜치 이름은 비울 수 있다 (이름 규칙은 ChatPlace). fetch면 원격의 from에서 (O5c) */
function copyOf(f: RequestFields, body: Record<string, unknown>): CopyWish | null {
  if (body.copy === undefined || body.copy === null) return null;
  const copy = f.nested('copy');
  const text = (name: string, max = 200) => copy.optionalText(name, max)?.trim() || null;
  const fetch =
    (body.copy as { fetch?: unknown }).fetch === undefined ? false : copy.boolean('fetch');
  const from = text('from');
  if (fetch && from === null) copy.reject('from', '받아 올 브랜치를 적어요');
  return { from, branch: text('branch'), fetch, repo: fetch ? text('repo', 500) : null };
}

/** 같은 일을 맡길 후보 (O4b): [{ engine, model? }] 둘이나 셋. 이름과 겹침은 ChatRival이 본다 */
function rivalsOf(f: RequestFields): readonly RivalWish[] {
  const rivals = f.optionalNestedList('rivals', ChatRival.MAX);
  if (rivals.length > 0 && rivals.length < ChatRival.MIN)
    f.reject('rivals', `후보는 ${ChatRival.MIN}~${ChatRival.MAX}개예요`);
  return rivals.map((r) => ({
    engine: r.text('engine', 40),
    model: r.optionalText('model', 80) ?? '',
  }));
}
export type RivalWish = { readonly engine: string; readonly model: string };

/** 줄 메모 (O3): [{ path, line, to?, quote?, body }] */
function notesOf(f: RequestFields): readonly CodeNote[] {
  return f.optionalNestedList('notes', ChatNotes.MAX).map((n) => ({
    path: n.text('path', 1000),
    line: n.integer('line', 1, 10_000_000),
    to: n.optionalInteger('to', 1, 10_000_000),
    quote: n.optionalText('quote', ChatNotes.QUOTE_MAX) ?? '',
    body: n.text('body', ChatNotes.BODY_MAX),
  }));
}

/** 보낼 말. 줄 메모가 있으면 말은 비워도 되고, 묶은 글이 한도를 넘으면 받지 않는다 */
function saidOf(f: RequestFields): string {
  const notes = notesOf(f);
  if (notes.length === 0) return f.text('message', Chat.MESSAGE_MAX);
  const said = ChatNotes.join(f.optionalText('message', Chat.MESSAGE_MAX), notes);
  if (said.length > Chat.MESSAGE_MAX)
    f.reject('notes', `메모와 코드를 더해 ${Chat.MESSAGE_MAX}자까지예요. 나눠서 보내 주세요`);
  return said;
}

/**
 * POST /api/chats { requestId, message, goal?, project?, deliver?, refs?, projectId?, target?, workDir?, copy?: { from?, branch?, fetch?, repo? }, takeover?: { chatId | sessionId, turn } }. 대화와 첫 메시지를 함께. 같은 requestId는 처음 만든 대화.
 * 상대는 늘 대표 (O-2): 예전 화면이 보내는 agentId는 읽지 않는다.
 * projectId: 대화의 프로젝트 (docs/운영.md 13.2, 열 때만).
 */
export class CreateChatInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly message: string,
    readonly goal: string | null,
    /** git 주소 그대로 (ChatProject가 맞춘다) */
    readonly project: string | null,
    /** 받을 것 (html · blog · browser · code, 비우면 대화 답. ChatResult.deliverOf가 본다) */
    readonly deliver: string | null,
    readonly refs: readonly RefPick[],
    readonly projectId: string | null,
    /** 일할 컴퓨터 (C2): "server" · 허브 id. 주지 않으면 이 서버 */
    readonly target: string | null,
    /** 작업 폴더 (L1): 대상 컴퓨터의 절대 경로. 주지 않거나 비우면 없음 */
    readonly workDir: string | null,
    /** 그 폴더의 사본(git worktree)에서 일한다 (O2). 주지 않거나 null이면 원본에서 */
    readonly copy: CopyWish | null,
    readonly rivals: readonly RivalWish[],
    /** 이어받을 세션과 회차 (O5c). 없으면 처음부터 */
    readonly takeover: Takeover | null = null,
  ) {
    super();
  }

  static from(raw: unknown): CreateChatInput {
    const body = (raw ?? {}) as Record<string, unknown>;
    return BaseRequest.read(
      raw,
      (f) =>
        new CreateChatInput(
          f.requestId(),
          f.text('message', Chat.MESSAGE_MAX),
          f.optionalText('goal', Chat.GOAL_MAX),
          f.optionalText('project', 400),
          f.optionalText('deliver', 20),
          refsOf(f, body),
          body.projectId === undefined || body.projectId === null ? null : f.uuid('projectId'),
          targetOf(f, f.optionalText('target', 36)) ?? null,
          workDirOf(f, body) ?? null,
          copyOf(f, body),
          rivalsOf(f),
          TakeoverInput.of(f, body),
        ),
    );
  }
}

/** GET /api/chats?q=: 찾기. 없으면 모든 대화 */
export class ListChatsInput extends BaseRequest {
  private constructor(
    /** 찾기 (Moida 2 S6): 제목이나 관리자가 보낸 메시지에 든 글자 */
    readonly q: string | null,
    /** 프로젝트의 대화만 (콘솔 K1: 프로젝트 판 옆의 Moda 대화 칸) */
    readonly projectId: string | null,
  ) {
    super();
  }

  static from(query: unknown): ListChatsInput {
    const body = (query ?? {}) as Record<string, unknown>;
    return BaseRequest.read(
      body,
      (f) =>
        new ListChatsInput(
          f.optionalText('q', 100)?.trim() || null,
          f.optionalText('projectId', 36) === null ? null : f.uuid('projectId'),
        ),
    );
  }
}

/**
 * PATCH /api/chats/:id/arrange { version, title?, pinned? } (Moida 2 S6 대화 관리): 이름 바꾸기 · 고정.
 * 주지 않은 칸은 그대로. 둘 다 없으면 400
 */
export class ArrangeChatInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly version: number,
    readonly title: string | null,
    readonly pinned: boolean | null,
  ) {
    super();
  }

  static from(id: string, raw: unknown): ArrangeChatInput {
    const body = (raw ?? {}) as Record<string, unknown>;
    return BaseRequest.read({ ...(raw as object), id }, (f) => {
      const title = body.title === undefined ? null : f.text('title', Chat.TITLE_MAX);
      const pinned = body.pinned === undefined ? null : f.boolean('pinned');
      if (title === null && pinned === null)
        f.reject('title', 'title이나 pinned 중 하나는 있어야 해요');
      return new ArrangeChatInput(f.uuid('id'), f.version(), title, pinned);
    });
  }
}

/**
 * POST /api/chats/:id/messages { requestId, version, message, refs?, notes? }. 같은 requestId는 한 번만 보낸다.
 * POST /api/chats/:id/redirect { requestId, version, message }: 도는 회차를 멈추고 이 말로 지시를 바꾼다 (H4h, 끝난 대화면 새 회차)
 */
export class SendChatInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly requestId: string,
    readonly version: number,
    readonly message: string,
    /** 이번 회차의 참조 (일하는 중에는 받지 않는다) */
    readonly refs: readonly RefPick[],
    readonly redirect: boolean,
    /** 새 회차를 후보 여럿에게 (O4b) */
    readonly rivals: readonly RivalWish[],
  ) {
    super();
  }

  static from(id: string, raw: unknown, redirect = false): SendChatInput {
    const body = (raw ?? {}) as Record<string, unknown>;
    return BaseRequest.read(
      { ...(raw as object), id },
      (f) =>
        new SendChatInput(
          f.uuid('id'),
          f.requestId(),
          f.version(),
          saidOf(f),
          redirect ? [] : refsOf(f, body),
          redirect,
          redirect ? [] : rivalsOf(f),
        ),
    );
  }
}

/**
 * PATCH /api/chats/:id { version, model, effort, stop_mode?, target?, workDir? }: 대화의 모델 · 생각 강도 (2026-11-15 B). 비우면(null · 빈 글)
 * 대표의 설정. stop_mode는 멈춤 기준 (L3: all · confirm · end). target은 일할 컴퓨터 (T3): "server"면 이 서버, 아니면 허브 id.
 * stop_mode · target은 주지 않으면 그대로
 */
export class TuneChatInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly version: number,
    readonly model: string | null,
    readonly effort: string | null,
    readonly stopMode: ChatStopMode | null,
    /** undefined면 그대로, null이면 이 서버, 글자면 그 허브 */
    readonly targetHub: string | null | undefined,
    /** 작업 폴더 (L1): undefined면 그대로(컴퓨터를 바꾸면 비움), null이면 없음 */
    readonly workDir: string | null | undefined,
  ) {
    super();
  }

  static from(id: string, raw: unknown): TuneChatInput {
    const body = (raw ?? {}) as Record<string, unknown>;
    return BaseRequest.read(
      { ...(raw as object), id },
      (f) =>
        new TuneChatInput(
          f.uuid('id'),
          f.version(),
          f.optionalText('model', 80),
          f.optionalText('effort', 20),
          TuneChatInput.stopOf(f, f.optionalText('stop_mode', 20)),
          targetOf(f, f.optionalText('target', 36)),
          workDirOf(f, body),
        ),
    );
  }

  /** 멈춤 기준은 값 목록 중 하나 (표의 CHECK와 같다) */
  private static stopOf(f: RequestFields, given: string | null): ChatStopMode | null {
    if (given === null || ValueList.has(CHAT_STOP_MODE, given)) return given;
    f.reject('stop_mode', `${CHAT_STOP_MODE.join(' · ')} 중 하나예요`);
    return null;
  }
}

/** GET /api/chats/:id */
export class ChatIdInput extends BaseRequest {
  private constructor(readonly id: string) {
    super();
  }

  static from(id: string): ChatIdInput {
    return BaseRequest.read({ id }, (f) => new ChatIdInput(f.uuid('id')));
  }
}

/**
 * MCP ask_agent { request_id, message, chat_id?, goal?, project?, deliver?, redirect? }: 기기가 서버 팀(대표)에 메시지를 보낸다.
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
  ) {
    super();
  }

  static readonly WAIT_MAX = 25;
  static readonly FROM = ['claude_code', 'codex'] as const;

  static from(raw: unknown): AskAgentInput {
    const body = (raw ?? {}) as Record<string, unknown>;
    return BaseRequest.read(
      raw,
      (f) =>
        new AskAgentInput(
          f.requestId('request_id'),
          f.text('message', Chat.MESSAGE_MAX),
          body.chat_id === undefined || body.chat_id === null ? null : f.uuid('chat_id'),
          f.optionalText('goal', Chat.GOAL_MAX),
          f.optionalText('project', 400),
          f.optionalText('deliver', 20),
          f.optionalInteger('wait_seconds', 0, AskAgentInput.WAIT_MAX) ?? 0,
          f.optionalBoolean('redirect'),
          ...AskAgentInput.placeOf(f, body),
        ),
    );
  }

  /** 폴더 · 사본 · 도구는 대화를 열 때만 정한다 */
  private static placeOf(
    f: RequestFields,
    body: Record<string, unknown>,
  ): [string | null, boolean, AskedFrom | null] {
    for (const name of ['work_dir', 'copy', 'from'])
      if (body.chat_id && body[name]) f.reject(name, '새 대화를 열 때만 정해요');
    const from = f.optionalText('from', 20);
    const known = AskAgentInput.FROM.find((tool) => tool === from) ?? null;
    if (from !== null && known === null) f.reject('from', 'claude_code · codex 중 하나예요');
    return [f.optionalText('work_dir', 600), f.optionalBoolean('copy'), known];
  }
}
type AskedFrom = (typeof AskAgentInput.FROM)[number];
