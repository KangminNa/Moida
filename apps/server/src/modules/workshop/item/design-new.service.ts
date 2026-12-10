import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseService,
  Database,
  Idempotency,
  RuleViolation,
  type Sql,
} from '../../platform';
import type { DesignNewInput } from '../design/design.input';
import { DesignFileRepository } from '../design/design.repository';
import { DesignAnswerView } from '../design/design.view';
import { DesignFile } from '../design/design-file';
import { PenpotGateway } from '../penpot/penpot.gateway';
import { PenpotQuery } from '../penpot/penpot.query';
import { PenpotSyncService } from '../penpot/penpot-sync.service';
import { RoomQuery } from '../room/room.query';
import { Item } from './item';
import { ItemRepository } from './item.repository';
import { ItemFiles } from './item-files.policy';

/** 만든 것: 결과물 · 본 파일 · AI 사본 (Idempotency에 남긴다) */
type Made = { itemId: string; fileId: string; copyFileId: string };

// 디자인을 Penpot에서 새로 (2026-12-07, docs/작업장.md 14.7): 지금 Penpot 도구는 가져온 파일의 사본에만 그려서
// 새 디자인은 HTML로 가던 것을 막는다. 디자이너 에이전트가 MCP room_design_new를 부르면 서버가 그 디자인 작업의
// Penpot 프로젝트에 빈 파일을 만들고(관리자 토큰, AI 없음) 결과물(종류 penpot)로 남긴 뒤 AI 사본 "<이름> · AI 제안"을 만든다.
// AI는 늘 그 사본에 그리고, 본 파일로 옮기는 것은 사람이다 (K2c). Penpot 호출은 트랜잭션 밖. 같은 request_id는 같은 파일
@Injectable()
export class DesignNewService extends BaseService {
  private static readonly KEY = 'room_design_new';

  constructor(
    db: Database,
    private readonly rooms: RoomQuery,
    private readonly penpotQuery: PenpotQuery,
    private readonly penpot: PenpotGateway,
    private readonly teams: PenpotSyncService,
  ) {
    super(db);
  }

  /** MCP room_design_new: 그 일 · 토큰의 디자인 작업, 고칠 권한 이상 */
  async create(actor: Actor, req: DesignNewInput): Promise<DesignAnswerView> {
    const seat = await this.rooms.seat(actor, await this.rooms.workRoom(actor), true);
    const room = seat.room;
    if (room.kind !== 'design')
      throw new RuleViolation('디자인 작업에서만 Penpot 파일을 만들어요').because('not_design');
    const spaceId = room.space_id;
    const once = (tx: Sql) => new Idempotency(tx, spaceId, req.requestId, DesignNewService.KEY);
    const done = await this.transaction((tx) => once(tx).peek());
    if (done) return this.answer(String(room.penpot_team_id), done as Made);
    const keys = await this.penpotQuery.moda(actor, spaceId);
    // 팀이 아직 없으면(Moda가 연 작업을 관리자가 Penpot에서 열기 전) 여기서 만든다 (2026-12-10)
    const ids: readonly [string, string] | null =
      room.penpot_team_id && room.penpot_project_id
        ? [room.penpot_team_id, room.penpot_project_id]
        : await this.teams.ensureTeam(spaceId, room.id);
    if (!ids) throw new RuleViolation('Penpot 연결이 꺼져 있어요').because('penpot_off');
    const [teamId, projectId] = ids;
    const fileId = await this.penpot.createFile(keys.owner, projectId, req.name);
    const copy = await this.penpot.duplicate(keys.owner, fileId, DesignFile.nameOf(req.name));
    const made = await this.transaction(async (tx): Promise<Made> => {
      const idem = once(tx);
      const before = await idem.previous();
      if (before) return before as Made;
      const now = new Date();
      const title = req.name.slice(0, ItemFiles.NAME_MAX);
      const item = Item.open(
        { spaceId, roomId: room.id, kind: 'penpot', penpotFileId: fileId },
        title,
        seat.by,
        now,
      );
      await new ItemRepository(tx).save(item);
      const at = { spaceId, roomId: room.id, itemId: item.id };
      await new DesignFileRepository(tx).save(DesignFile.open(at, copy, now));
      const out = { itemId: item.id, fileId, copyFileId: copy };
      await idem.remember(out);
      return out;
    });
    return this.answer(teamId, made);
  }

  private answer(teamId: string, made: Made): DesignAnswerView {
    return new DesignAnswerView({
      item_id: made.itemId,
      file_id: made.fileId,
      copy_file_id: made.copyFileId,
      ai_file_url: this.penpot.workspaceUrl(teamId, made.copyFileId),
    });
  }
}
