import { TableRepository } from '../../platform';
import { lines, rawChunks, sessions } from '../session.schema';
import type { RawChunkRow, SessionRow, SessionTool } from '../session.tables';
import { Session } from './session';
import type { ParsedLine } from './session-parse.policy';

// session.sessions ↔ Session (S1b). 딸린 표 셋은 세션 줄의 잠금 안에서 함께 쓴다:
// 원본 조각(raw_chunks, 추가만) · 정리본 줄(lines, 자리 source_ref로 겹치지 않게) · 모르는 줄 종류의 셈(unknowns)
export class SessionRepository extends TableRepository<SessionRow, Session> {
  protected readonly table = sessions;
  protected readonly noun = '세션';

  protected toEntity(row: SessionRow): Session {
    return Session.restore(row);
  }

  /** 기기의 세션 파일 하나를 잠근다. 처음이면 빈 줄을 먼저 넣어(겹치면 그대로) 잠글 줄을 만든다 */
  async lockFile(
    fresh: Session,
    deviceId: string,
    tool: SessionTool,
    fileKey: string,
  ): Promise<Session> {
    await this.sql`
      INSERT INTO session.sessions ${this.sql(fresh.unsaved as never)}
      ON CONFLICT (device_id, tool, file_key) DO NOTHING`;
    const found = await this.findOne(
      { device_id: deviceId, tool, file_key: fileKey },
      { lock: true },
    );
    if (!found) throw new Error('세션 줄을 잠그지 못했어요');
    return found;
  }

  /** 같은 자리에서 시작한 원본 조각의 끝 (없으면 null) */
  async chunkEnd(sessionId: string, fromByte: number): Promise<number | null> {
    const [row] = await this.sql<{ to_byte: number }[]>`
      SELECT to_byte FROM session.raw_chunks WHERE session_id = ${sessionId} AND from_byte = ${fromByte}`;
    return row?.to_byte ?? null;
  }

  async addChunk(
    sessionId: string,
    fromByte: number,
    toByte: number,
    blobHash: string,
  ): Promise<void> {
    await this.insertRows(rawChunks, {
      session_id: sessionId,
      from_byte: fromByte,
      to_byte: toByte,
      blob_hash: blobHash,
    });
  }

  /** 세션의 원본 조각 (앞에서부터) */
  chunks(sessionId: string): Promise<readonly Pick<RawChunkRow, 'from_byte' | 'blob_hash'>[]> {
    return this.sql`
      SELECT from_byte, blob_hash FROM session.raw_chunks
       WHERE session_id = ${sessionId} ORDER BY from_byte`;
  }

  /** 다시 잠글 조각을 앞에서부터 (키 바꾸기, S1f). after: 앞 묶음의 마지막 [세션 id, 자리] */
  chunkPage(
    after: readonly [string, number] | null,
    limit: number,
  ): Promise<readonly Pick<RawChunkRow, 'session_id' | 'from_byte' | 'blob_hash'>[]> {
    return this.sql`
      SELECT session_id, from_byte, blob_hash FROM session.raw_chunks
       ${after === null ? this.sql`` : this.sql`WHERE (session_id, from_byte) > (${after[0]}::uuid, ${after[1]})`}
       ORDER BY session_id, from_byte LIMIT ${limit}`;
  }

  /** 다시 잠근 조각의 파일을 바꾼다 (트리거가 blob_hash만 허락한다). 그사이 바뀌었으면 false */
  async rekeyChunk(
    sessionId: string,
    fromByte: number,
    oldHash: string,
    newHash: string,
  ): Promise<boolean> {
    const rows = await this.sql`
      UPDATE session.raw_chunks SET blob_hash = ${newHash}
       WHERE session_id = ${sessionId} AND from_byte = ${fromByte} AND blob_hash = ${oldHash}
      RETURNING 1`;
    return rows.length > 0;
  }

  /** 이 줄들 가운데 이미 넣은 자리 */
  async seenRefs(sessionId: string, refs: readonly string[]): Promise<ReadonlySet<string>> {
    if (refs.length === 0) return new Set();
    const rows = await this.sql<{ source_ref: string }[]>`
      SELECT source_ref FROM session.lines
       WHERE session_id = ${sessionId} AND source_ref = ANY(${refs as string[]})`;
    return new Set(rows.map((r) => r.source_ref));
  }

  /** 정리본 줄을 이어 붙인다 (순번은 지금 줄 수 다음부터) */
  async addLines(sessionId: string, after: number, parsed: readonly ParsedLine[]): Promise<void> {
    for (let i = 0; i < parsed.length; i += 500)
      await this.insertRows(
        lines,
        parsed.slice(i, i + 500).map((line, j) => ({
          ...line,
          session_id: sessionId,
          seq: after + i + j + 1,
        })),
      );
  }

  /** 다시 파싱: 정리본 줄 · 모르는 줄 셈을 비운다 (원본은 그대로) */
  async clearParsed(sessionId: string): Promise<void> {
    await this.sql`DELETE FROM session.lines WHERE session_id = ${sessionId}`;
    await this.sql`DELETE FROM session.unknowns WHERE session_id = ${sessionId}`;
  }

  async addUnknown(sessionId: string, unknown: Readonly<Record<string, number>>): Promise<void> {
    for (const [type, count] of Object.entries(unknown))
      await this.sql`
        INSERT INTO session.unknowns (session_id, type, count)
        VALUES (${sessionId}, ${type.slice(0, 200)}, ${count})
        ON CONFLICT (session_id, type) DO UPDATE SET count = session.unknowns.count + EXCLUDED.count`;
  }

  /** 같은 기기 · 같은 도구에서 원본 id가 그것인 세션 (부모 찾기) */
  async idBySource(session: Session, deviceId: string, sourceId: string): Promise<string | null> {
    const [row] = await this.sql<{ id: string }[]>`
      SELECT id FROM session.sessions
       WHERE device_id = ${deviceId} AND tool = ${session.tool} AND source_id = ${sourceId}
         AND id <> ${session.id}
       ORDER BY created_at LIMIT 1`;
    return row?.id ?? null;
  }

  /** 이 세션을 부모로 기다리던 같은 기기의 세션을 잇는다 */
  async adoptChildren(session: Session, deviceId: string): Promise<void> {
    if (!session.sourceId) return;
    await this.sql`
      UPDATE session.sessions SET parent_id = ${session.id}, version = version + 1
       WHERE device_id = ${deviceId} AND tool = ${session.tool}
         AND parent_source_id = ${session.sourceId} AND parent_id IS NULL AND id <> ${session.id}`;
  }

  /** 지금 파서보다 낮은 판으로 만든 세션의 id (다시 파싱할 것) */
  async staleIds(rev: number, limit: number): Promise<readonly string[]> {
    const rows = await this.sql<{ id: string }[]>`
      SELECT id FROM session.sessions WHERE parse_rev < ${rev} ORDER BY id LIMIT ${limit}`;
    return rows.map((r) => r.id);
  }

  /** 다시 파싱할 세션을 공간 없이 잠근다 (서버 자신) */
  lockById(id: string): Promise<Session | null> {
    return this.findOne({ id }, { lock: true });
  }
}
