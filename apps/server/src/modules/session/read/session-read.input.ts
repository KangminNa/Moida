import { BaseRequest } from '../../platform';
import { LINE_KIND, LINE_ROLE, SESSION_ORIGIN, SESSION_TOOL } from '../session.tables';

// 당겨 읽기 도구의 입력 모양 (S1c, docs/세션.md 7장). Moda가 카드로 찾고 → 목차로 좁히고 → 줄 범위만 읽는다

/**
 * session_find { query?, tool?, origin?, signal?, chat_id?, cwd?, since?, limit? }
 * 주인의 목록 (S1f): GET api/sessions?q=&tool=&origin=&device=&cursor= (30개씩, cursor는 앞 쪽 응답의 next 그대로)
 */
export class SessionFindInput extends BaseRequest {
  static readonly QUERY_MAX = 200;
  static readonly LIMIT_MAX = 10;
  /** 화면의 한 쪽 */
  static readonly PAGE = 30;
  private static readonly CURSOR = /^(\d{4}-\d\d-\d\dT[\d:.]+Z)\|([0-9a-f-]{36})$/;

  private constructor(
    readonly query: string | null,
    readonly tool: string | null,
    readonly origin: string | null,
    readonly signal: string | null,
    readonly chatId: string | null,
    readonly cwd: string | null,
    readonly since: Date | null,
    readonly limit: number,
    /** 세션을 올린 기기 (화면의 거르기) */
    readonly deviceId: string | null = null,
    /** 이 자리(마지막 때 · id)보다 앞선 것부터 (화면의 다음 쪽) */
    readonly before: readonly [Date, string] | null = null,
  ) {
    super();
  }

  /** 다음 쪽을 부를 값: 이 쪽의 마지막 줄 */
  static cursorAfter(at: Date, id: string): string {
    return Buffer.from(`${at.toISOString()}|${id}`).toString('base64url');
  }

  static fromQuery(query: unknown): SessionFindInput {
    return BaseRequest.read(query, (f) => {
      const cursor = f.optionalText('cursor', 200);
      const match = SessionFindInput.CURSOR.exec(
        cursor ? Buffer.from(cursor, 'base64url').toString() : '',
      );
      if (cursor && !match) f.reject('cursor', '앞 쪽 응답의 next 값을 그대로 보내 주세요');
      const tool = f.optionalText('tool', 40);
      if (tool !== null && !(SESSION_TOOL as readonly string[]).includes(tool))
        f.reject('tool', SESSION_TOOL.join(' · '));
      const origin = f.optionalText('origin', 40);
      if (origin !== null && !(SESSION_ORIGIN as readonly string[]).includes(origin))
        f.reject('origin', SESSION_ORIGIN.join(' · '));
      return new SessionFindInput(
        f.optionalText('q', SessionFindInput.QUERY_MAX)?.trim() || null,
        tool,
        origin,
        null,
        null,
        null,
        null,
        SessionFindInput.PAGE,
        f.optionalText('device', 36) === null ? null : f.uuid('device'),
        match?.[1] && match[2] ? [new Date(match[1]), match[2]] : null,
      );
    });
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

/** session_outline { session_id }, 주인은 GET api/sessions/:id (S1f) */
export class SessionOutlineInput extends BaseRequest {
  private constructor(readonly sessionId: string) {
    super();
  }

  static fromParam(id: unknown): SessionOutlineInput {
    return BaseRequest.read(
      { session_id: id },
      (f) => new SessionOutlineInput(f.uuid('session_id')),
    );
  }

  static fromTool(raw: unknown): SessionOutlineInput {
    return BaseRequest.read(raw, (f) => new SessionOutlineInput(f.uuid('session_id')));
  }
}

/** session_read { session_id, from_seq | from: "resume", to_seq?, roles? }, 주인은 GET api/sessions/:id/lines?from_seq=|from=resume (S1f) */
export class SessionReadInput extends BaseRequest {
  /** 한 번에 읽는 줄 수 */
  static readonly LINES_MAX = 200;
  static readonly RESUME = 'resume';

  private constructor(
    readonly sessionId: string,
    /** null이면 이어 읽을 자리부터 (마지막 compact 요약 줄, 없으면 1, S1d) */
    readonly fromSeq: number | null,
    /** null이면 시작에서 200줄 */
    readonly toSeq: number | null,
    readonly roles: readonly string[] | null,
  ) {
    super();
  }

  /** 시작 줄이 정해진 뒤의 끝 줄 (200줄까지) */
  endOf(from: number): number {
    return Math.min(this.toSeq ?? Number.MAX_SAFE_INTEGER, from + SessionReadInput.LINES_MAX - 1);
  }

  /** 쿼리 문자열의 숫자를 숫자로 바꿔 도구와 같은 검사를 거친다 */
  static fromQuery(id: unknown, query: unknown): SessionReadInput {
    const q = (query ?? {}) as Record<string, unknown>;
    const num = (v: unknown) => (typeof v === 'string' && /^\d{1,8}$/.test(v) ? Number(v) : v);
    return SessionReadInput.fromTool({
      session_id: id,
      from: q.from,
      from_seq: num(q.from_seq),
      to_seq: num(q.to_seq),
    });
  }

  static fromTool(raw: unknown): SessionReadInput {
    return BaseRequest.read(raw, (f) => {
      const resume = f.optionalText('from', 20);
      if (resume !== null && resume !== SessionReadInput.RESUME) f.reject('from', 'resume만 써요');
      const from = f.optionalInteger('from_seq', 1, 10_000_000);
      if ((from === null) === (resume === null))
        f.reject('from_seq', 'from_seq와 from: "resume" 가운데 하나만 줘요');
      const to = f.optionalInteger('to_seq', 1, 10_000_000);
      if (to !== null && resume !== null) f.reject('to_seq', 'from: "resume"과 함께 쓰지 않아요');
      if (to !== null && from !== null && to < from) f.reject('to_seq', 'from_seq보다 작아요');
      const roles = f.optionalTextList('roles', 5, 20);
      if (roles?.some((r) => !(LINE_ROLE as readonly string[]).includes(r)))
        f.reject('roles', LINE_ROLE.join(' · '));
      return new SessionReadInput(f.uuid('session_id'), from, to, roles);
    });
  }
}
