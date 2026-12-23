import { BaseRequest, type RequestFields } from '../../platform';

/** 이어받을 원본: 대화나 사람이 직접 쓴 세션 가운데 하나 */
export type TakeoverSource =
  | { readonly chatId: string; readonly sessionId: null }
  | { readonly chatId: null; readonly sessionId: string };
/** 그 원본의 몇 회차까지 */
export type Takeover = TakeoverSource & { readonly turn: number };

function sourceOf(f: RequestFields, body: Readonly<Record<string, unknown>>): TakeoverSource {
  const given = (name: string) => body[name] !== undefined && body[name] !== null;
  if (given('chatId') === given('sessionId'))
    f.reject('chatId', 'chatId와 sessionId 가운데 하나만 적어요');
  return given('sessionId')
    ? { chatId: null, sessionId: f.uuid('sessionId') }
    : { chatId: given('chatId') ? f.uuid('chatId') : '', sessionId: null };
}

// 세션 이어받기의 입력 (O5c 2026-12-23, docs/팀.md 8장)

/** GET /api/takeover?chatId= | sessionId= : 이어받기 전에 볼 원본. /links는 이어받은 관계 */
export class TakeoverInput extends BaseRequest {
  private constructor(readonly source: TakeoverSource) {
    super();
  }

  static from(query: unknown): TakeoverInput {
    const body = (query ?? {}) as Record<string, unknown>;
    return BaseRequest.read(body, (f) => new TakeoverInput(sourceOf(f, body)));
  }

  /** POST /api/chats의 takeover { chatId | sessionId, turn } */
  static of(f: RequestFields, body: Readonly<Record<string, unknown>>): Takeover | null {
    if (body.takeover === undefined || body.takeover === null) return null;
    const take = f.nested('takeover');
    const source = sourceOf(take, body.takeover as Record<string, unknown>);
    return { ...source, turn: take.integer('turn', 1, 2_147_483_647) };
  }
}
