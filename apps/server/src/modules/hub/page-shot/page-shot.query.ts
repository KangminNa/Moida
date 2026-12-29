import type { Readable } from 'node:stream';
import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, BlobStore, Database, NotFound } from '../../platform';
import type { PageShotRow } from '../hub.tables';
import { PageShotListView, PageShotView } from './page-shot.view';

/** 사진 하나의 내용. 머리글은 입구가 붙인다 */
export class PageShotContent {
  static readonly CSP = "sandbox; default-src 'none'";

  constructor(
    readonly mime: string,
    readonly stream: Readable,
  ) {}
}

// 화면 사진 읽기 (2026-12-29, docs/허브.md 5d-3장). 세션이 팀에 열려 있어 그 대화의 사진도 팀 사람이 본다. 7일이 지난 것은 없다
@Injectable()
export class PageShotQuery extends BaseQuery {
  private static readonly LIST_MAX = 100;

  constructor(
    db: Database,
    private readonly blobs: BlobStore,
  ) {
    super(db);
  }

  /** 한 대화의 사진, 찍은 차례로 (많으면 최근 것) */
  async ofChat(actor: Actor, chatId: string): Promise<PageShotListView> {
    actor.assertPerson();
    const rows = await this.sql<PageShotRow[]>`
      SELECT * FROM hub.page_shots
       WHERE chat_id = ${chatId} AND space_id = ${actor.requireSpace()} AND expires_at > now()
       ORDER BY id DESC LIMIT ${PageShotQuery.LIST_MAX}`;
    return new PageShotListView(rows.reverse().map((r) => new PageShotView(r)));
  }

  async image(actor: Actor, id: string): Promise<PageShotContent> {
    actor.assertPerson();
    const row = await this.live(actor, id);
    return new PageShotContent(row.mime, await this.blobs.open(row.blob_hash));
  }

  /** 막 남긴 것 (서비스의 답) */
  async one(actor: Actor, id: string): Promise<PageShotView> {
    return new PageShotView(await this.live(actor, id));
  }

  /** hashes 가운데 아직 보이는 사진이 가리키는 것 (BlobStore.registerUse) */
  async usedBlobs(actor: Actor, hashes: readonly string[]): Promise<readonly string[]> {
    actor.assertOwnerOrSystem();
    const rows = await this.sql<{ hash: string }[]>`
      SELECT DISTINCT blob_hash AS hash FROM hub.page_shots
       WHERE blob_hash = ANY(${hashes as string[]}::text[]) AND expires_at > now()`;
    return rows.map((r) => r.hash);
  }

  private async live(actor: Actor, id: string): Promise<PageShotRow> {
    const [row] = await this.sql<PageShotRow[]>`
      SELECT * FROM hub.page_shots
       WHERE id = ${id} AND space_id = ${actor.requireSpace()} AND expires_at > now()`;
    if (!row) throw new NotFound('화면 사진을 찾을 수 없어요');
    return row;
  }
}
