import { randomUUID } from 'node:crypto';
import file from '../protocol.v1.json';
import { type Schema, SchemaCheck } from './schema';

// 허브 프로토콜 v1 (docs/허브.md 4장, 원본 protocol.v1.json). 봉투 { type, id, ts, data } 하나.
// 받는 것도 보내는 것도 같은 스키마로 본다: 모르는 type · 칸은 거절 (어긋난 것을 조용히 넘기지 않는다)

export type Direction = 'up' | 'down';

/** 서버 → 허브 메시지 종류 */
export type DownType =
  | 'welcome'
  | 'grants'
  | 'script'
  | 'reply'
  | 'stop'
  | 'proc.stop'
  | 'error'
  | 'l2.answer'
  | 'commands'
  | 'notes'
  | 'features'
  | 'apis'
  | 'sessions.set'
  | 'sessions.import'
  | 'repo.look'
  | 'workspace.make'
  | 'workspace.remove'
  | 'workspace.gather'
  | 'workspace.close'
  | 'workspace.check'
  | 'check.stop'
  | 'code.ask'
  | 'watch.turn'
  | 'watch.off'
  | 'flow.turn'
  | 'flow.set'
  | 'direct.overlap'
  | 'github.press';
/** 허브 → 서버 메시지 종류 */
export type UpType =
  | 'hello'
  | 'event'
  | 'pause'
  | 'halt'
  | 'grant.off'
  | 'grant.answer'
  | 'grant.give'
  | 'share.off'
  | 'state'
  | 'l2.ask'
  | 'script.local'
  | 'sessions.state'
  | 'direct.state'
  | 'repo.state'
  | 'workspace.state'
  | 'code.state'
  | 'app.trail'
  | 'check.state'
  | 'watch.state'
  | 'site.api'
  | 'site.api.off'
  | 'flow.state'
  | 'flow.new'
  | 'github.state';

export interface Envelope<T extends string = string> {
  readonly type: T;
  readonly id: string;
  readonly ts?: string;
  readonly data: Readonly<Record<string, unknown>>;
}

/** 서버가 연결을 받지 않을 때의 한 줄 (봉투가 아니다, 닫기 4003) */
export interface Refused {
  readonly type: 'refused';
  readonly code: string;
}

const defs = file.$defs as unknown as Record<string, Schema>;

// biome-ignore lint/complexity/noStaticOnlyClass: 프로토콜 v1의 읽기 · 만들기 한 곳 (상태는 스키마 파일뿐)
export class Protocol {
  static readonly VERSION = file.version;
  private static readonly check = new SchemaCheck(defs);
  private static readonly envelope = file.envelope as unknown as Schema;
  private static readonly types: Readonly<Record<Direction, Readonly<Record<string, Schema>>>> = {
    up: file.up as unknown as Record<string, Schema>,
    down: file.down as unknown as Record<string, Schema>,
  };

  /** 메시지 하나가 어긋난 곳. 비면 맞다 */
  static problems(dir: Direction, raw: unknown): string[] {
    const outer = Protocol.check.problems(Protocol.envelope, raw);
    if (outer.length > 0) return outer;
    const msg = raw as Envelope;
    const schema = Protocol.types[dir][msg.type];
    if (!schema) return [`$.type: 모르는 종류예요 (${msg.type})`];
    return Protocol.check.problems(schema, msg.data, '$.data');
  }

  /** 서버가 보낸 것: 맞으면 봉투, 아니면 오류 */
  static readDown(raw: unknown): Envelope<DownType> | Refused {
    if (Protocol.isRefused(raw)) return raw;
    const problems = Protocol.problems('down', raw);
    if (problems.length > 0) throw new ProtocolError(problems);
    return raw as Envelope<DownType>;
  }

  /** 보낼 것을 만든다. 모양이 틀리면 보내지 않고 멈춘다 (허브 코드의 버그) */
  static up(type: UpType, data: Readonly<Record<string, unknown>>): Envelope<UpType> {
    const msg = { type, id: randomUUID(), ts: new Date().toISOString(), data };
    const problems = Protocol.problems('up', msg);
    if (problems.length > 0) throw new ProtocolError(problems);
    return msg;
  }

  /** 스키마 정의 하나로 값 보기 (L2가 낸 단계 · 서버의 스크립트) */
  static problemsOf(def: string, value: unknown): string[] {
    const schema = defs[def];
    if (!schema) throw new Error(`모르는 정의예요: ${def}`);
    return Protocol.check.problems(schema, value);
  }

  private static isRefused(raw: unknown): raw is Refused {
    return (
      typeof raw === 'object' &&
      raw !== null &&
      (raw as { type?: unknown }).type === 'refused' &&
      typeof (raw as { code?: unknown }).code === 'string'
    );
  }
}

export class ProtocolError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(`프로토콜과 다른 메시지예요: ${problems.slice(0, 3).join(', ')}`);
  }
}
