import { Injectable } from '@nestjs/common';
import { type Actor, AgentActor } from '../base/actor';
import { BaseQuery } from '../base/base-query';
import { NotFound } from '../base/errors';
import type { ErrorMarkRow } from '../platform.tables';
import type { ErrorMarksInput } from './error-mark.input';
import { ErrorMarkListView, ErrorMarkView } from './error-mark.view';

// 모은 오류 읽기 (스스로 고치기, 2026-12-12). 관리자 · 에이전트(작업 토큰)는 자기 공간과 공간 없는 오류,
// 서버 자신(task의 고치기 일 열기)은 정한 공간의 열린 것만
@Injectable()
export class ErrorMarkQuery extends BaseQuery {
  private static readonly SHOWN = 50;

  /** 목록 (마지막에 난 것부터 50개, 스택 없이). id면 그 하나 (스택까지) */
  async list(actor: Actor, req: ErrorMarksInput): Promise<ErrorMarkListView> {
    const space = ErrorMarkQuery.spaceOf(actor);
    if (req.id !== null) return new ErrorMarkListView([await this.one(space, req.id)]);
    const rows = await this.sql<ErrorMarkRow[]>`
      SELECT * FROM platform.error_marks
       WHERE (space_id = ${space} OR space_id IS NULL) AND status = ANY(${[...req.statuses]}::text[])
       ORDER BY last_at DESC, id DESC
       LIMIT ${ErrorMarkQuery.SHOWN}`;
    return new ErrorMarkListView(rows.map((r) => new ErrorMarkView(r, false)));
  }

  /** 고칠 차례의 열린 오류 (서버 자신): 많이 난 것 · 먼저 난 것부터 limit개 */
  async waiting(actor: Actor, spaceId: string, limit: number): Promise<ErrorMarkListView> {
    actor.assertOwnerOrSystem();
    const rows = await this.sql<ErrorMarkRow[]>`
      SELECT * FROM platform.error_marks
       WHERE (space_id = ${spaceId} OR space_id IS NULL) AND status = 'open'
       ORDER BY count DESC, first_at, id
       LIMIT ${limit}`;
    return new ErrorMarkListView(rows.map((r) => new ErrorMarkView(r)));
  }

  private async one(space: string, id: string): Promise<ErrorMarkView> {
    const [row] = await this.sql<ErrorMarkRow[]>`
      SELECT * FROM platform.error_marks
       WHERE id = ${id} AND (space_id = ${space} OR space_id IS NULL)`;
    if (!row) throw new NotFound('오류를 찾을 수 없어요');
    return new ErrorMarkView(row);
  }

  /** 관리자나 작업 토큰의 공간 */
  static spaceOf(actor: Actor): string {
    if (actor instanceof AgentActor) return AgentActor.require(actor).spaceId;
    actor.assertOwner();
    return actor.requireSpace();
  }
}
