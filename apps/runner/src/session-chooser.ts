import { AiLogin } from './ai-login';
import { ClaudeOnce } from './claude-once';
import type { Json } from './json';
import type { McpClient } from './mcp-client';
import type { MoidaServer } from './moida-server';
import type { PromptPack } from './prompt-pack';

/** 고른 회차 하나 (session_plan의 chosen 한 칸) */
export interface ChosenTurn {
  readonly session_id: string;
  readonly n: number;
  readonly role: string;
  readonly why: string;
}

/** 고른 결과: 회차들과, 앞 대화로 푼 새 말의 뜻 한 문장 (Q1, 앞 대화가 없으면 빈 글) */
export interface Chosen {
  readonly turns: readonly ChosenTurn[];
  readonly reading: string;
}

/** 무엇에 볼 세션을 고르나. Moda의 대화 일(taskId)이거나 사람의 도구에 붙일 것(client, 앱의 지난 세션 붙이기 F1)이다 */
export interface ChooseFor {
  /** 사람의 말 그대로 */
  readonly request: string;
  /** 이 말 앞의 말과 답 [말한 쪽, 글] (ChatTurn.recent). 있으면 "그거" · "그때"를 여기서 푼다 (Q1) */
  readonly before?: readonly (readonly [string, string])[];
  /** 대화 화면에 "고르는 중"을 보일 일. 없으면 보이지 않는다 */
  readonly taskId?: string;
  /** 사람의 도구가 지금 하는 세션 "<도구>:<id>": 카드에서 뺀다 */
  readonly client?: string;
  /** 모두 합친 마감 (기본 TOTAL_MS) */
  readonly ms?: number;
}

/** 모델의 답 한 번: 고른 번호들과, 목록에 없는 옛 세션을 찾을 낱말 */
interface Answer {
  readonly picks: readonly { ref: string; role: string; why: string }[];
  readonly terms: readonly string[];
  readonly want: string;
}

/**
 * 지난 세션 고르기 (context 계획 C5a, docs/세션.md 10장): 빠른 모델이 카드를 보고 고르고, 고른 것만 한 단계 내려간다.
 *   세션 카드 → 볼 세션(5개까지) → 그 회차 카드 → 볼 회차(10개까지) → session_plan의 chosen
 * 길은 코드가 정한다: 차례 · 개수 · 마감 · 모델을 부르는 수(3번까지), 그리고 카드에 없는 번호는 버린다. 모델은 카드 가운데 고르기만 한다.
 * 목록에 옛 세션을 다 싣지 못했고 맞는 것이 없을 때만 모델이 준 낱말로 목록을 한 번 더 받는다.
 * 앞 대화가 있으면(Q1) 고르기 전에 새 말의 뜻을 한 문장으로 풀게 하고, 회차 카드는 그 뜻의 낱말로 받는다. 부르는 수는 같다.
 * null이면 고르지 못한 것 (꺼 둠 · 짧은 승인 · 늦음 · 읽지 못한 답): 부른 쪽이 점수로 고르기를 쓴다. 빈 목록은 "볼 세션 없음"이다
 */
export class SessionChooser {
  static readonly MODEL = 'haiku';
  /** 재어 보니 두 번 합쳐 가운데 7초 · 가장 늦은 것 13초였다 (세션.md 10장) */
  static readonly TURN_MS = 12_000;
  static readonly TOTAL_MS = 22_000;
  static readonly SESSIONS = 5;
  static readonly TURNS = 10;
  static readonly DOING = '지난 세션에서 볼 것을 고르는 중';
  private static readonly ROLES = ['now', 'decided', 'ref'];
  private static readonly REQUEST = 1500;
  /** 앞 대화의 말 · 답 하나의 길이, 드문 낱말을 찾으라고 서버에 주는 마지막 말과 답의 길이 */
  static readonly BEFORE = 400;
  static readonly READING = 200;
  private readonly claude: ClaudeOnce;

  constructor(
    private readonly server: Pick<MoidaServer, 'aiLogin' | 'live'>,
    private readonly prompts: PromptPack,
    bin?: string,
  ) {
    this.claude = new ClaudeOnce(
      SessionChooser.MODEL,
      SessionChooser.TURN_MS,
      'moida-choose-',
      bin,
      'low',
    );
  }

  async choose(of: ChooseFor, mcp: McpClient, stop: AbortSignal): Promise<Chosen | null> {
    const signal = AbortSignal.any([stop, AbortSignal.timeout(of.ms ?? SessionChooser.TOTAL_MS)]);
    let shown = false;
    try {
      let cards = await this.cards(mcp, of, {}, signal);
      if (cards.optionalText('skip') !== null)
        return cards.text('skip') === 'empty' ? { turns: [], reading: '' } : null;
      shown = true;
      this.show(of, SessionChooser.DOING);
      let answer = await this.ask('choose-sessions', of, cards, signal);
      if (answer?.picks.length === 0 && answer.terms.length > 0 && cards.number('left') > 0) {
        cards = await this.cards(mcp, of, { terms: answer.terms }, signal);
        answer = await this.ask('choose-sessions', of, cards, signal);
      }
      if (!answer) return null;
      const reading = of.before?.length ? answer.want : '';
      const sessions = SessionChooser.found(answer, cards, SessionChooser.SESSIONS);
      if (sessions.length === 0) return { turns: [], reading };
      const read = reading ? { ...of, request: `${of.request}\n${reading}` } : of;
      const turns = await this.cards(
        mcp,
        read,
        { sessions: [...new Set(sessions.map((s) => s.session_id))] },
        signal,
      );
      const last = await this.ask('choose-turns', of, turns, signal, reading);
      if (!last) return null;
      return { turns: SessionChooser.found(last, turns, SessionChooser.TURNS), reading };
    } catch {
      return null;
    } finally {
      if (shown) this.show(of, '');
    }
  }

  private cards(mcp: McpClient, of: ChooseFor, more: object, signal: AbortSignal): Promise<Json> {
    const client = of.client ? { client_session: of.client } : {};
    const request = of.request.slice(0, 4000);
    const last = (of.before ?? []).slice(-2).map(([, text]) => text);
    const before = last.length ? { before: last.join('\n') } : {};
    return mcp.call('session_cards', { request, ...before, ...client, ...more }, 0, signal);
  }

  private async ask(
    template: string,
    of: ChooseFor,
    cards: Json,
    signal: AbortSignal,
    reading = '',
  ): Promise<Answer | null> {
    const before = (of.before ?? [])
      .map(([from, text]) =>
        this.prompts.fill(from.endsWith('owner') ? 'choose-owner' : 'choose-agent', { text }),
      )
      .join('\n');
    const login = await this.server.aiLogin('claude', signal);
    const text = await this.claude.think(
      this.prompts.fill(template, { before: before !== '' }),
      this.prompts.fill('choose-ask', {
        now: cards.text('now'),
        before,
        request: of.request.slice(0, SessionChooser.REQUEST),
        reading,
        cards: cards.text('text'),
      }),
      AiLogin.of(login.token, null, login.method),
      signal,
    );
    return SessionChooser.read(text);
  }

  /** 대화 화면의 "하는 일" 한 줄. 보내지 못해도 고르기는 그대로 간다 */
  private show(of: ChooseFor, doing: string): void {
    if (!of.taskId) return;
    void this.server.live(of.taskId, { text: '', thinking: '', doing }).catch(() => false);
  }

  /** 카드에 있는 번호만, 모델이 쓴 차례로 max개까지 (같은 번호는 한 번) */
  private static found(answer: Answer, cards: Json, max: number): ChosenTurn[] {
    const refs = new Map(cards.list('refs').map((r) => [r.text('ref'), r]));
    const out: ChosenTurn[] = [];
    for (const p of answer.picks) {
      const ref = refs.get(p.ref);
      if (!ref || !refs.delete(p.ref)) continue;
      out.push({ session_id: ref.text('sessionId'), n: ref.number('n'), role: p.role, why: p.why });
    }
    return out.slice(0, max);
  }

  /** 모델의 답 {"want","picks":[{"ref","role","why"}],"terms":[…]}. 모양이 틀리면 null */
  static read(text: string): Answer | null {
    try {
      const raw = JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)) as {
        picks?: unknown;
        terms?: unknown;
        want?: unknown;
      };
      if (!Array.isArray(raw.picks)) return null;
      const picks = (raw.picks as { ref?: unknown; role?: unknown; why?: unknown }[])
        .filter((p) => typeof p?.ref === 'string')
        .map((p) => ({
          ref: p.ref as string,
          role: SessionChooser.ROLES.includes(p.role as string) ? (p.role as string) : 'ref',
          why: typeof p.why === 'string' ? p.why.slice(0, 200) : '',
        }));
      const terms = (Array.isArray(raw.terms) ? raw.terms : [])
        .filter((t): t is string => typeof t === 'string' && t.trim().length >= 2)
        .map((t) => t.trim().slice(0, 80))
        .slice(0, 5);
      const want = typeof raw.want === 'string' ? raw.want.replace(/\s+/g, ' ').trim() : '';
      return { picks, terms, want: want.slice(0, SessionChooser.READING) };
    } catch {
      return null;
    }
  }
}
