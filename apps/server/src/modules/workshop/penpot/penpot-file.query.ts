import { Injectable } from '@nestjs/common';
import { type Actor, BaseQuery, Conflict, Database, NotFound, RuleViolation } from '../../platform';
import { penpotSettings } from '../workshop.schema';
import { PenpotGateway } from './penpot.gateway';
import { type DesignFileLine, DesignFileListView } from './penpot.view';

// 콘솔의 Penpot 화면 (U4c 2026-12-07, docs/작업장.md 19.11): 보관하지 않은 디자인 작업의 Penpot 결과물(본 파일 · AI 사본)과
// 그 파일의 편집기 주소. 관리자만 (회원은 작업 화면의 "Penpot로 열기"). 편집기 주소는 View가 아니라 302로만 나간다
@Injectable()
export class PenpotFileQuery extends BaseQuery {
  /** 화면 하나에 보이는 파일 수 (최근에 판이 쌓인 것부터) */
  static readonly LIMIT = 100;

  constructor(
    db: Database,
    private readonly penpot: PenpotGateway,
  ) {
    super(db);
  }

  /** GET api/design-files: 파일마다 작업 · 프로젝트 · 마지막 그림 판 · 적용하지 않은 AI 사본 */
  async list(actor: Actor): Promise<DesignFileListView> {
    actor.assertOwner();
    const rows = await this.sql<DesignFileLine[]>`
      SELECT i.id, i.title, i.penpot_file_id, i.room_id, r.name AS room_name, r.project_id,
        (SELECT v.id FROM workshop.item_versions v
          WHERE v.item_id = i.id AND v.mime LIKE 'image/%' ORDER BY v.n DESC LIMIT 1) AS thumb_version_id,
        (SELECT f.ai_file_id FROM workshop.design_files f
          WHERE f.item_id = i.id AND f.applied_at IS NULL LIMIT 1) AS ai_file_id,
        COALESCE((SELECT max(v.created_at) FROM workshop.item_versions v WHERE v.item_id = i.id),
          i.created_at) AS updated_at
      FROM workshop.items i
      JOIN workshop.rooms r ON r.id = i.room_id
      WHERE r.space_id = ${actor.requireSpace()} AND r.kind = 'design' AND r.state = 'active'
        AND i.kind = 'penpot'
      ORDER BY updated_at DESC
      LIMIT ${PenpotFileQuery.LIMIT}`;
    return new DesignFileListView(rows, Boolean(this.penpot.origin));
  }

  /**
   * GET api/design-files/:id/open?copy=1: 그 파일(copy면 AI 사본)의 Penpot 편집기 주소.
   * 연결이 꺼졌으면 422 penpot_off, 작업 팀을 아직 맞추지 않았으면 409 penpot_not_ready, 사본이 없으면 409 no_ai_copy
   */
  async openUrl(actor: Actor, itemId: string, copy: boolean): Promise<string> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    const [row] = await this.sql<
      { penpot_file_id: string | null; team: string | null; ai_file_id: string | null }[]
    >`
      SELECT i.penpot_file_id, r.penpot_team_id AS team,
        (SELECT f.ai_file_id FROM workshop.design_files f
          WHERE f.item_id = i.id AND f.applied_at IS NULL LIMIT 1) AS ai_file_id
      FROM workshop.items i
      JOIN workshop.rooms r ON r.id = i.room_id
      WHERE i.id = ${itemId} AND r.space_id = ${spaceId} AND r.kind = 'design'
        AND r.state = 'active' AND i.kind = 'penpot'`;
    if (!row) throw new NotFound('없는 Penpot 파일이에요');
    const setting = await this.row(penpotSettings, { space_id: spaceId });
    if (!this.penpot.origin || !setting?.token_ciphertext)
      throw new RuleViolation('Penpot 연결이 꺼져 있어요').because('penpot_off');
    if (!row.team) throw new Conflict('Penpot을 아직 맞추지 않았어요').because('penpot_not_ready');
    const fileId = copy ? row.ai_file_id : row.penpot_file_id;
    if (!fileId) throw new Conflict('AI 사본이 없어요').because('no_ai_copy');
    return this.penpot.fileUrl(row.team, fileId);
  }
}
