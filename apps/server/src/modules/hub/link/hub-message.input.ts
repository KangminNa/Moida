import { BaseRequest, type RequestFields } from '../../platform';

// 허브가 보내는 메시지 (허브 프로토콜 v1, apps/hub/protocol.v1.json, docs/허브.md 4장).
// 봉투 하나: { type, id, ts, data }. 모르는 type · 모르는 칸은 거절한다 (프로토콜이 어긋난 것을 조용히 넘기지 않는다)

/** 봉투 */
export class HubMessageInput extends BaseRequest {
  static readonly TYPES = [
    'hello',
    'event',
    'pause',
    'halt',
    'grant.off',
    'grant.answer',
    'grant.give',
    'share.off',
    'state',
    'l2.ask',
    'script.local',
    'sessions.state',
    'direct.state',
    'github.state',
    'repo.state',
    'workspace.state',
    'code.state',
    'app.trail',
    'check.state',
    'watch.state',
    'site.api',
    'site.api.off',
    'flow.state',
    'flow.new',
  ] as const;
  private static readonly KEYS = ['type', 'id', 'ts', 'data'];

  private constructor(
    readonly type: (typeof HubMessageInput.TYPES)[number],
    readonly id: string,
    readonly data: Readonly<Record<string, unknown>>,
  ) {
    super();
  }

  static from(raw: unknown): HubMessageInput {
    return BaseRequest.read(raw, (f) => {
      HubMessageInput.only(f, raw, HubMessageInput.KEYS);
      const type = f.text('type', 20);
      const known = HubMessageInput.TYPES.find((t) => t === type);
      if (type && !known) f.reject('type', `${HubMessageInput.TYPES.join(' · ')} 중 하나여야 해요`);
      f.optionalText('ts', 40);
      return new HubMessageInput(known ?? 'hello', f.uuid('id'), f.optionalRecord('data'));
    });
  }

  /** 모르는 칸을 거절한다 */
  static only(f: RequestFields, raw: unknown, keys: readonly string[]): void {
    if (typeof raw !== 'object' || raw === null) return;
    for (const key of Object.keys(raw)) if (!keys.includes(key)) f.reject(key, '모르는 칸이에요');
  }
}
