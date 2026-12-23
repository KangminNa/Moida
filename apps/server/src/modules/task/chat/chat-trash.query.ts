import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery } from '../../platform';
import type { ChatRow } from '../task.tables';
import { ChatTrashLineView, ChatTrashView } from './chat-trash.view';

// 휴지통의 대화 읽기 (2026-11-19 휴지통 A). ChatQuery가 길어져 나눴다 (2026-12-08)
@Injectable()
export class ChatTrashQuery extends BaseQuery {
  private static readonly LIMIT = 200;

  /** 휴지통의 내 대화. 넣은 때가 늦은 순으로 LIMIT개까지 */
  async trash(actor: Actor): Promise<ChatTrashView> {
    actor.assertPerson();
    const rows = await this.sql<
      (Pick<ChatRow, 'id' | 'title' | 'turns' | 'updated_at' | 'version'> & {
        deleted_at: Date;
      })[]
    >`
      SELECT id, title, turns, updated_at, version, deleted_at FROM task.chats
      WHERE space_id = ${actor.requireSpace()} AND deleted_at IS NOT NULL
        AND owner_id IS NOT DISTINCT FROM ${actor.ownerId}
      ORDER BY deleted_at DESC, id DESC LIMIT ${ChatTrashQuery.LIMIT}`;
    return new ChatTrashView(rows.map((r) => new ChatTrashLineView(r)));
  }
}
