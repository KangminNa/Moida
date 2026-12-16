import { BaseRequest } from '../../platform';
import { LINE_KIND, LINE_ROLE, SESSION_ORIGIN, SESSION_TOOL } from '../session.tables';

// 당겨 읽기 도구의 입력 모양 (S1c, docs/세션.md 7장). Moda가 카드로 찾고 → 목차로 좁히고 → 줄 범위만 읽는다

/** session_find { query?, tool?, origin?, signal?, chat_id?, cwd?, since?, limit? } */
export class SessionFindInput extends BaseRequest {
  static readonly QUERY_MAX = 200;
  static readonly LIMIT_MAX = 10;

  private constructor(
    readonly query: string | null,
    readonly tool: string | null,
    readonly origin: string | null,
    readonly signal: string | null,
    readonly chatId: string | null,
    readonly cwd: string | null,
    readonly since: Date | null,
    readonly limit: number,
  ) {
    super();
  }

  static fromTool(raw: unknown): SessionFindInput {
    return BaseRequest.read(raw, (f) => {
      const pick = (name: string, list: readonly string[]): string | null => {
        const value = f.optionalText(name, 40);
        if (value !== null && !list.includes(value))
          f.reject(name, `${list.join(' · ')} 가운데 하나`);
        return value;
      };
      return new SessionFindInput(
        f.optionalText('query', SessionFindInput.QUERY_MAX),
        pick('tool', SESSION_TOOL),
        pick('origin', SESSION_ORIGIN),
        pick(
          'signal',
          LINE_KIND.filter((k) => !['say', 'tool', 'summary'].includes(k)),
        ),
        f.optionalText('chat_id', 36) === null ? null : f.uuid('chat_id'),
        f.optionalText('cwd', 500),
        f.optionalDate('since'),
        f.optionalInteger('limit', 1, SessionFindInput.LIMIT_MAX) ?? SessionFindInput.LIMIT_MAX,
      );
    });
  }
}

/** session_outline { session_id } */
export class SessionOutlineInput extends BaseRequest {
  private constructor(readonly sessionId: string) {
    super();
  }

  static fromTool(raw: unknown): SessionOutlineInput {
    return BaseRequest.read(raw, (f) => new SessionOutlineInput(f.uuid('session_id')));
  }
}

/** session_read { session_id, from_seq, to_seq?, roles? } */
export class SessionReadInput extends BaseRequest {
  /** 한 번에 읽는 줄 수 */
  static readonly LINES_MAX = 200;

  private constructor(
    readonly sessionId: string,
    readonly fromSeq: number,
    readonly toSeq: number,
    readonly roles: readonly string[] | null,
  ) {
    super();
  }

  static fromTool(raw: unknown): SessionReadInput {
    return BaseRequest.read(raw, (f) => {
      const from = f.integer('from_seq', 1, 10_000_000);
      const to =
        f.optionalInteger('to_seq', 1, 10_000_000) ?? from + SessionReadInput.LINES_MAX - 1;
      if (to < from) f.reject('to_seq', 'from_seq보다 작아요');
      const roles = f.optionalTextList('roles', 5, 20);
      if (roles?.some((r) => !(LINE_ROLE as readonly string[]).includes(r)))
        f.reject('roles', LINE_ROLE.join(' · '));
      return new SessionReadInput(
        f.uuid('session_id'),
        from,
        Math.min(to, from + SessionReadInput.LINES_MAX - 1),
        roles,
      );
    });
  }
}
