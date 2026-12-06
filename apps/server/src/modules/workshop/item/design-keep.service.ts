import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseService,
  BlobStore,
  Database,
  ExternalFailure,
  Idempotency,
  RuleViolation,
  type Sql,
} from '../../platform';
import type { DesignKeepInput } from '../design/design.input';
import { DesignQuery } from '../design/design.query';
import { DesignTabGateway } from '../design/design-tab.gateway';
import { PenpotQuery } from '../penpot/penpot.query';
import { Item } from './item';
import { ItemQuery } from './item.query';
import { ItemRepository } from './item.repository';
import type { ItemPutView } from './item.view';
import { ItemFiles } from './item-files.policy';

// 보드를 그림 버전으로 남기기 (G3, 2026-12-06, docs/작업장.md 19.7): 디자이너 에이전트가 AI 사본에 시안 보드를 2~3개 그리고
// 보드마다 MCP room_design_keep을 부르면, 서버가 Moda 탭에서 그 보드를 PNG로 받아(AI 없음) 그 작업의 새 파일 결과물
// "시안 · <제목>"으로 남긴다. Moda 에이전트는 그 버전들을 offer_drafts의 room_version_id로 시안 고르기 카드에 낸다.
// 받기 · 저장은 트랜잭션 밖에서, 짧은 트랜잭션에서 작업 · 회원 한도를 다시 세고 버전을 더한다 (CardService와 같은 순서)
@Injectable()
export class DesignKeepService extends BaseService {
  private static readonly KEY = 'room_design_keep';
  static readonly PREFIX = '시안 · ';

  constructor(
    db: Database,
    private readonly design: DesignQuery,
    private readonly penpot: PenpotQuery,
    private readonly items: ItemQuery,
    private readonly blobs: BlobStore,
    private readonly tab: DesignTabGateway,
  ) {
    super(db);
  }

  /** MCP room_design_keep: 그 일 · 토큰의 작업, 고칠 권한 이상, 이미 있는 AI 사본에서만 */
  async keep(actor: Actor, req: DesignKeepInput): Promise<ItemPutView> {
    const { seat, aiFileId } = await this.design.target(actor, req.itemId);
    if (aiFileId === null)
      throw new RuleViolation(
        'AI 사본이 아직 없어요: room_design으로 열고 그린 뒤에 남겨요',
      ).because('no_ai_copy');
    const room = seat.room;
    const spaceId = room.space_id;
    const once = (tx: Sql) =>
      req.requestId === null
        ? null
        : new Idempotency(tx, spaceId, req.requestId, DesignKeepService.KEY);
    const done = await this.transaction((tx) => once(tx)?.peek() ?? Promise.resolve(null));
    if (done) return this.items.putResult(actor, String(done.itemId), null);
    const keys = await this.penpot.moda(actor, spaceId);
    const teamId = String(room.penpot_team_id);
    const out = await this.tab.run(spaceId, teamId, aiFileId, keys.mcpKey, 'export_shape', {
      shapeId: req.shapeId,
      format: 'png',
    });
    const image = out.images[0];
    if (out.isError || !image)
      throw new ExternalFailure(`보드를 그림으로 받지 못했어요: ${out.text.slice(0, 200)}`).because(
        'design_shot',
      );
    const blob = await this.blobs.save(Buffer.from(image.data, 'base64'), 'image/png');
    const free = await this.blobs.freeBytes();
    const id = await this.transaction(async (tx) => {
      const idem = once(tx);
      const before = await idem?.previous();
      if (before) return String(before.itemId);
      const repo = new ItemRepository(tx);
      await repo.lockFiles(room.id, seat.member);
      const member = seat.member === null ? null : await repo.memberBytes(seat.member);
      ItemFiles.assertRoom(await repo.roomBytes(room.id), member, blob.size, free);
      const now = new Date();
      const title = `${DesignKeepService.PREFIX}${req.title}`.slice(0, ItemFiles.NAME_MAX);
      const item = Item.open({ spaceId, roomId: room.id, kind: 'file' }, title, seat.by, now);
      item.attach(1, blob, null, seat.by, req.note, now);
      item.via(seat.engine);
      await repo.save(item);
      await idem?.remember({ itemId: item.id });
      return item.id;
    });
    return this.items.putResult(actor, id, null);
  }
}
