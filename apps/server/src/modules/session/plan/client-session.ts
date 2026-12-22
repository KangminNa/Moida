import type { RequestFields } from '../../platform';
import type { SessionTool } from '../session.tables';

/**
 * 사람의 AI 도구가 지금 하는 세션 (F1, docs/세션.md 11장): "<도구>:<그 도구의 세션 id>".
 * 앱이 첫 질문에 지난 세션을 붙일 때 넘긴다: 카드에서 이 세션을 빼고, 계획을 이 세션의 것으로 남긴다
 */
export class ClientSession {
  static readonly MAX = 120;
  static readonly PATTERN = '^(claude_code|codex):[A-Za-z0-9_-]{1,100}$';
  private static readonly SHAPE = new RegExp(ClientSession.PATTERN);

  private constructor(
    readonly tool: SessionTool,
    readonly sourceId: string,
  ) {}

  /** 입력의 client_session. 없으면 null */
  static read(f: RequestFields): ClientSession | null {
    const raw = f.optionalText('client_session', ClientSession.MAX);
    if (raw === null) return null;
    if (!ClientSession.SHAPE.test(raw))
      f.reject('client_session', '"claude_code:<세션 id>" 또는 "codex:<세션 id>"예요');
    const at = raw.indexOf(':');
    return new ClientSession(raw.slice(0, at) as SessionTool, raw.slice(at + 1));
  }

  toString(): string {
    return `${this.tool}:${this.sourceId}`;
  }
}
