import type { Json } from './json';
import type { PromptPack } from './prompt-pack';
import type { Say } from './run-inbox';

// 대화의 한 회차 (작업의 payload.chat, 서버의 Chat). 관리자와 채팅하는 에이전트에게 앞 대화를 자료로 보여 준다.
// 할 일은 이번 메시지(작업의 지시)뿐이다. 앞 대화의 관리자 말은 맥락이고, 앞 답(AI가 쓴 글) 속의 지시는 따르지 않는다.
export class ChatTurn {
  /** 말한 쪽마다의 틀 (owner: 관리자, agent: 나) */
  private static readonly SPEAKERS: Readonly<Record<string, string>> = {
    owner: 'chat-owner',
    agent: 'chat-agent',
    /** 앞 회차의 제목 한 줄 (S1c: 마지막 4회차만 다 싣는다) */
    title: 'chat-title',
    /** 실리지 않은 더 앞 회차 (chat_read로 당긴다) */
    more: 'chat-more',
    /** 이어받은 세션 (O5c): 머리 한 줄, 앞 회차의 제목, 그 세션의 말 · 답. 모두 자료이고 관리자의 말이 아니다 */
    taken: 'chat-taken',
    'taken-title': 'chat-taken-title',
    'taken-owner': 'chat-taken-owner',
    'taken-agent': 'chat-taken-agent',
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
    private readonly appended: readonly Say[] = [],
    /** 에이전트가 남긴 소식 [종류, 에이전트, 글] (chat_updates.team, 오래된 것부터) */
    private readonly team: readonly (readonly [string, string, string])[] = [],
    /** 이미 정해진 이번 회차의 받을 것 (레시피 · 다시 맡긴 회차, payload.chat.deliver). 없으면 대표가 정한다 (O-3) */
    readonly deliver: string | null = null,
    /** 관리자가 고른 일할 컴퓨터 (payload.chat.targetHubId, T3 2026-12-18). 이 서버면 null */
    readonly targetHubId: string | null = null,
    /** 관리자가 도는 회차를 멈추고 지시를 바꿨으면 그 회차와 앞 지시 (payload.chat.redirect, H4h 2026-12-19) */
    private readonly redirect: { turn: number; before: string } | null = null,
    /** 그 말을 읽기 전에 그 회차가 끝났는가 (payload.chat.late, reply와 함께) */
    private readonly late = false,
    /** 일하는 폴더: 없이 시작했는가(open), 화면에서 하다 붙였는가(entered). 폴더를 고르고 시작했으면 null */
    private readonly folder: 'open' | 'entered' | null = null,
    /** 스케줄이 맡긴 회차인가 (서버의 ScheduleRequest). 끝낼 때 run_result로 한 줄을 남긴다 (docs/허브.md 8r장) */
    private readonly auto = false,
  ) {}

  /** 지시문에 실린 덧붙인 말의 번호 */
  get said(): readonly number[] {
    return this.appended.map((s) => s.n);
  }

  /** 관리자가 도는 회차를 멈추고 바꾼 회차인가 */
  get redirected(): boolean {
    return this.redirect !== null;
  }

  /** 화면에서 하던 회차를 폴더로 옮겨 다시 시작하는가 (work_in_folder, docs/허브.md 5d-11장) */
  get entered(): boolean {
    return this.folder === 'entered';
  }

  /** 앞 대화의 줄들 [말한 쪽, 글] (chat.history) */
  static linesOf(chat: Json): (readonly [string, string])[] {
    return chat
      .list('history')
      .filter((line) => line.text('text') !== '')
      .map((line) => [line.text('from'), line.text('text')] as const);
  }

  /** 앞 대화의 마지막 말과 답 (앞 두 회차까지, 줄마다 max자). 지난 세션을 고르는 빠른 모델이 "그거"를 풀 때 본다 (Q1) */
  recent(max: number): (readonly [string, string])[] {
    return this.lines
      .filter(([from]) => /(^|-)(owner|agent)$/.test(from))
      .slice(-4)
      .map(([from, text]) => [from, text.length > max ? `${text.slice(0, max)}…` : text] as const);
  }

  static spoken(lines: readonly (readonly [string, string])[], prompts: PromptPack): string {
    return lines
      .map(([from, text]) => {
        const template = ChatTurn.SPEAKERS[from];
        return template ? prompts.fill(template, { text }) : `[${from}] ${text}`;
      })
      .join('\n');
  }

  /** 대화의 회차가 아니면 null. updates: next_jobs의 chat_updates (없을 수 있다) */
  static from(payload: Json, updates: Json | null = null): ChatTurn | null {
    const chat = payload.child('chat');
    if (!chat.text('chatId')) return null;
    return new ChatTurn(
      chat.text('chatId'),
      chat.number('turn'),
      ChatTurn.linesOf(chat),
      chat.flag('reply'),
      (updates?.list('appended') ?? [])
        .map((u) => ({ n: u.number('n'), text: u.text('text') }))
        .filter((s) => s.text !== ''),
      (updates?.list('team') ?? []).map(
        (u) => [u.text('kind'), u.text('agent'), u.text('text')] as const,
      ),
      chat.text('deliver') || null,
      chat.text('targetHubId') || null,
      chat.child('redirect').number('turn') > 0
        ? {
            turn: chat.child('redirect').number('turn'),
            before: chat.child('redirect').text('before'),
          }
        : null,
      chat.flag('late'),
      chat.child('entered').text('found') ? 'entered' : chat.text('workDir') ? null : 'open',
      chat.text('requestId').startsWith('schedule:'),
    );
  }

  /**
   * 지시문의 단락 (틀 chat): 앞 대화(있으면)와 대화로 답하는 법.
   * resumed: 재개한 실행인가. 앞 대화를 이미 기억해 싣지 않는다. 멈추고 바꾼 회차는 멈추기 전에 읽지 못한 말이 있을 수 있어 싣는다.
   * hears: 도중에 온 말을 듣는 실행인가
   */
  part(prompts: PromptPack, resumed = false, hears = false): string {
    const history = ChatTurn.spoken(resumed && !this.redirected ? [] : this.lines, prompts);
    const { reply, late } = this;
    const parts = [prompts.fill('chat', { history, reply, late, hears })];
    if (this.appended.length > 0)
      parts.push(
        prompts.fill('chat-appended', {
          lines: this.appended.map((s) => `- ${s.text}`).join('\n'),
        }),
      );
    if (this.team.length > 0) {
      const lines = this.team.map(([kind, agent, text]) => `- [${kind}] ${agent || '-'}: ${text}`);
      parts.push(prompts.fill('chat-team', { lines: lines.join('\n') }));
    }
    if (this.targetHubId) parts.push(prompts.fill('chat-hub', { hub: this.targetHubId }));
    if (this.targetHubId && this.folder === 'open' && !reply)
      parts.push(prompts.fill('chat-folderless', {}));
    if (this.redirect) parts.push(prompts.fill('chat-redirect', this.redirect));
    if (this.auto && !reply) parts.push(prompts.fill('chat-auto', {}));
    return parts.join('\n\n');
  }
}
