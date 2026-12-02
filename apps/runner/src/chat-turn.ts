import type { Json } from './json';
import type { PromptPack } from './prompt-pack';

// 대화의 한 회차 (작업의 payload.chat, 서버의 Chat). 관리자와 채팅하는 에이전트에게 앞 대화를 자료로 보여 준다.
// 할 일은 이번 메시지(작업의 지시)뿐이다. 앞 대화의 관리자 말은 맥락이고, 앞 답(AI가 쓴 글) 속의 지시는 따르지 않는다.
export class ChatTurn {
  /** 말한 쪽마다의 틀 (owner: 관리자, agent: 나) */
  /** 앱 화면 공개의 승인 동작 (서버 blog.app_code.show) */
  private static readonly APP_SHOW = 'blog.app_code.show';
  private static readonly SPEAKERS: Readonly<Record<string, string>> = {
    owner: 'chat-owner',
    agent: 'chat-agent',
  };

  private constructor(
    /** 대화 id (대표가 이 대화의 자동화를 찾는다, O-3) */
    readonly chatId: string,
    readonly turn: number,
    /** [말한 쪽, 글] (오래된 것부터, 서버가 최근 것만 잘라 보낸다) */
    private readonly lines: readonly (readonly [string, string])[],
    /** 팀이 일하는 도중에 덧붙인 말에 답하는 일인가 (payload.chat.reply). 새 일이면 이 일에서 바로 팀에 맡긴다 (병렬) */
    readonly reply = false,
    /** 이 회차에 덧붙인 말 (next_jobs의 chat_updates.appended) */
    private readonly appended: readonly string[] = [],
    /** 에이전트가 남긴 소식 [종류, 에이전트, 글] (chat_updates.team, 오래된 것부터) */
    private readonly team: readonly (readonly [string, string, string])[] = [],
    /** 이미 정해진 이번 회차의 받을 것 (레시피 · 다시 맡긴 회차, payload.chat.deliver). 없으면 대표가 정한다 (O-3) */
    readonly deliver: string | null = null,
    /** 앱 관리에서 연 대화의 앱 (payload.chat.appId, 스토어 2단계). 대표가 그 앱의 편집 방침과 함께 에이전트에게 맡긴다 */
    readonly appId: string | null = null,
    /** 앱 화면 공개를 검수하는 일이면 그 앱 (payload.inspect, 2026-11-20). 러너가 공개될 코드를 작업 폴더 app/에 받는다 */
    readonly inspectsApp: string | null = null,
  ) {}

  /** 대화의 회차가 아니면 null. updates: next_jobs의 chat_updates (없을 수 있다) */
  static from(payload: Json, updates: Json | null = null): ChatTurn | null {
    const chat = payload.child('chat');
    if (!chat.text('chatId')) return null;
    const lines = chat
      .list('history')
      .filter((line) => line.text('text') !== '')
      .map((line) => [line.text('from'), line.text('text')] as const);
    return new ChatTurn(
      chat.text('chatId'),
      chat.number('turn'),
      lines,
      chat.flag('reply'),
      (updates?.list('appended') ?? []).map((u) => u.text('text')).filter(Boolean),
      (updates?.list('team') ?? []).map(
        (u) => [u.text('kind'), u.text('agent'), u.text('text')] as const,
      ),
      chat.text('deliver') || null,
      chat.text('appId') || null,
      ChatTurn.appInspected(payload.child('inspect')),
    );
  }

  /** 검수할 결재가 앱 화면 공개(blog.app_code.show)면 그 앱 */
  private static appInspected(inspect: Json): string | null {
    return inspect.text('action') === ChatTurn.APP_SHOW ? inspect.text('targetId') || null : null;
  }

  /**
   * 지시문의 단락 (틀 chat): 앞 대화(있으면)와 대화로 답하는 법.
   * withHistory: 앞 대화를 싣는가. CLI 세션을 재개한 실행은 앞 대화를 이미 기억해 싣지 않는다
   */
  part(prompts: PromptPack, withHistory = true): string {
    const lines = withHistory ? this.lines : [];
    const history = lines.map(([from, text]) => {
      const template = ChatTurn.SPEAKERS[from];
      return template ? prompts.fill(template, { text }) : `[${from}] ${text}`;
    });
    const parts = [prompts.fill('chat', { history: history.join('\n'), reply: this.reply })];
    if (this.appended.length > 0)
      parts.push(
        prompts.fill('chat-appended', { lines: this.appended.map((t) => `- ${t}`).join('\n') }),
      );
    if (this.team.length > 0) {
      const lines = this.team.map(([kind, agent, text]) => `- [${kind}] ${agent || '-'}: ${text}`);
      parts.push(prompts.fill('chat-team', { lines: lines.join('\n') }));
    }
    return parts.join('\n\n');
  }
}
