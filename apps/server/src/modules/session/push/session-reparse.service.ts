import { Injectable, Logger } from '@nestjs/common';
import {
  type Actor,
  BaseService,
  BlobStore,
  Database,
  SecretBox,
  SensitivePolicy,
} from '../../platform';
import type { SessionRow } from '../session.tables';
import { SessionRepository } from './session.repository';
import { type ParsedLine, type ParseState, SessionParsePolicy } from './session-parse.policy';
import { SessionRaw } from './session-raw';
import { SessionTurnPolicy } from './session-turn.policy';

// 다시 파싱 (S1b): 파서의 판(PARSE_REV)이 오르면 옛 판으로 만든 세션의 정리본을 원본 조각에서 다시 만든다.
// 원본을 여는 일은 트랜잭션 밖에서 하고, 트랜잭션 안에서는 세션 줄을 잠근 뒤 그사이 조각이 붙지 않았는지 보고 바꾼다
// (붙었으면 건너뛰고 다음 시작 때 다시)
@Injectable()
export class SessionReparseService extends BaseService {
  private static readonly BATCH = 50;
  private readonly log = new Logger('SessionReparse');

  constructor(
    db: Database,
    private readonly blobs: BlobStore,
    private readonly box: SecretBox,
    private readonly sensitive: SensitivePolicy,
  ) {
    super(db);
  }

  /** 옛 판의 세션을 모두 다시 만든다. 다시 만든 수 */
  async reparseStale(actor: Actor): Promise<number> {
    actor.assertOwnerOrSystem();
    let done = 0;
    const failed = new Set<string>();
    for (;;) {
      const ids = (
        await new SessionRepository(this.db.sql).staleIds(
          SessionParsePolicy.REV,
          SessionReparseService.BATCH + failed.size,
        )
      ).filter((id) => !failed.has(id));
      if (ids.length === 0) return done;
      for (const id of ids)
        try {
          if (await this.reparse(id)) done++;
          else failed.add(id);
        } catch (error) {
          failed.add(id);
          this.log.error(`세션 ${id}를 다시 만들지 못했어요: ${(error as Error).message}`);
        }
    }
  }

  private async reparse(id: string): Promise<boolean> {
    const repo = new SessionRepository(this.db.sql);
    const [row] = await this.db.sql<SessionRow[]>`SELECT * FROM session.sessions WHERE id = ${id}`;
    if (!row) return false;
    let state: ParseState = SessionParsePolicy.EMPTY;
    const lines: ParsedLine[] = [];
    const unknown: Record<string, number> = {};
    for (const chunk of await repo.chunks(id)) {
      const parsed = SessionParsePolicy.read(row.tool, state, await this.open(chunk.blob_hash));
      lines.push(...parsed.lines);
      for (const [type, n] of Object.entries(parsed.unknown))
        unknown[type] = (unknown[type] ?? 0) + n;
      state = parsed.state;
    }
    const read = SessionParsePolicy.read(row.tool, state, Buffer.alloc(0)).meta;
    const meta = { ...read, title: read.title && this.sensitive.hide(read.title) };
    const clean = SessionParsePolicy.fresh(lines, new Set()).map((line) => ({
      ...line,
      text: this.sensitive.hide(line.text),
    }));
    const turns = SessionTurnPolicy.next(null, clean, meta.cwd, 1);
    return this.transaction(async (tx) => {
      const store = new SessionRepository(tx);
      const session = await store.lockById(id);
      if (!session || session.rawBytes !== row.raw_bytes || !session.stale) return false;
      await store.clearParsed(id);
      await store.addLines(id, 0, clean);
      await store.saveTurns(id, turns);
      await store.addUnknown(id, unknown);
      session.name(row.given_title && this.sensitive.hide(row.given_title));
      session.reparsed(state, meta, clean.length, new Date());
      await store.save(session);
      return true;
    });
  }

  private async open(hash: string): Promise<Buffer> {
    const parts: Buffer[] = [];
    for await (const part of await this.blobs.open(hash)) parts.push(part as Buffer);
    return SessionRaw.unpack(this.box, Buffer.concat(parts));
  }
}
