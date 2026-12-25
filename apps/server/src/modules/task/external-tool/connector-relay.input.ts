import { BaseRequest, NotFound } from '../../platform';

type Raw = Readonly<Record<string, string | string[] | undefined>>;

/** 이어 줄 요청 하나 (Streamable HTTP의 POST · DELETE). 넘기는 머리글은 정한 것만: 작업 토큰 · 쿠키는 나가지 않는다 */
export class RelayInput extends BaseRequest {
  private static readonly NAME = /^[a-z][a-z0-9-]{1,29}$/;
  private static readonly PASSED = [
    'accept',
    'mcp-session-id',
    'mcp-protocol-version',
    'last-event-id',
  ] as const;

  private constructor(
    readonly name: string,
    readonly method: 'POST' | 'DELETE',
    readonly headers: Readonly<Record<string, string>>,
    readonly body: string | null,
    /** 이 요청이 부르는 도구 (tools/call의 이름, 묶음이면 여럿) */
    readonly calls: readonly string[],
    /** 요청 로그에 남길 한 줄 */
    readonly said: string,
  ) {
    super();
  }

  static from(name: string, method: 'POST' | 'DELETE', raw: Raw, body: unknown): RelayInput {
    if (!RelayInput.NAME.test(name)) throw new NotFound('그런 MCP가 없어요');
    const headers: Record<string, string> = {};
    for (const key of RelayInput.PASSED) {
      const value = raw[key];
      if (typeof value === 'string') headers[key] = value;
    }
    if (method === 'DELETE') return new RelayInput(name, method, headers, null, [], `x-${name} 끝`);
    headers['content-type'] = 'application/json';
    const messages = (Array.isArray(body) ? body : [body]) as {
      method?: unknown;
      params?: { name?: unknown };
    }[];
    const calls = messages.flatMap((m) =>
      m?.method === 'tools/call' ? [String(m.params?.name ?? '')] : [],
    );
    const said = calls[0] ?? String(messages[0]?.method ?? '답');
    // 본 것과 나가는 것이 같게: 읽은 JSON을 다시 적어 보낸다
    const text = JSON.stringify(body);
    return new RelayInput(name, method, headers, text, calls, `x-${name} ${said}`);
  }
}
