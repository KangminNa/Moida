import { TableRepository } from '../../platform';
import { roomTemplates, templateProposals, templates, templateVersions } from '../workshop.schema';
import type { TemplateProposalRow, TemplateRow, TemplateVersionRow } from '../workshop.tables';
import { Template } from './template';
import { TemplateProposal } from './template-proposal';

// workshop.templates ↔ Template, 새 버전은 template_versions에 (추가만). 작업이 고른 템플릿(room_templates)과
// 버전 검사 기록(version_checks)도 이 묶음이 쓴다
export class TemplateRepository extends TableRepository<TemplateRow, Template> {
  protected readonly table = templates;
  protected readonly noun = '템플릿';

  protected toEntity(row: TemplateRow): Template {
    return Template.restore(row);
  }

  protected override async saveParts(template: Template): Promise<void> {
    const version = template.addedVersion;
    if (version) await this.insertRows(templateVersions, version);
  }

  /** 템플릿의 마지막 버전 (아직 없으면 null) */
  async latest(templateId: string): Promise<TemplateVersionRow | null> {
    const [row] = await this.sql<TemplateVersionRow[]>`
      SELECT * FROM workshop.template_versions WHERE template_id = ${templateId}
      ORDER BY n DESC LIMIT 1`;
    return row ?? null;
  }

  /** 작업이 고른 템플릿을 통째로 바꾼다 (작업을 잠근 뒤에) */
  async pick(spaceId: string, roomId: string, ids: readonly string[]): Promise<void> {
    await this.sql`SELECT 1 FROM workshop.rooms WHERE id = ${roomId} FOR UPDATE`;
    await this.deleteRows(roomTemplates, { room_id: roomId });
    if (ids.length > 0)
      await this.insertRows(
        roomTemplates,
        ids.map((id) => ({ room_id: roomId, template_id: id, space_id: spaceId })),
      );
  }

  /** 그 작업이 고른 템플릿인가 */
  picked(roomId: string, templateId: string): Promise<boolean> {
    return this.exists(roomTemplates, { room_id: roomId, template_id: templateId });
  }

  /** 검사할 버전: 글(post) 결과물의 n번째 판과 작업. 아니면 null */
  async postVersion(
    spaceId: string,
    itemId: string,
    n: number,
  ): Promise<{ id: string; room_id: string; body: string } | null> {
    const [row] = await this.sql<{ id: string; room_id: string; body: string }[]>`
      SELECT v.id, i.room_id, coalesce(v.body, '') AS body FROM workshop.item_versions v
      JOIN workshop.items i ON i.id = v.item_id
      WHERE i.id = ${itemId} AND i.space_id = ${spaceId} AND i.kind = 'post' AND v.n = ${n}`;
    return row ?? null;
  }

  /** 작업이 고른 글 템플릿들의 마지막 버전 (보관한 템플릿 빼고) */
  roomPostVersions(roomId: string): Promise<TemplateVersionRow[]> {
    return this.sql<TemplateVersionRow[]>`
      SELECT DISTINCT ON (t.id) v.* FROM workshop.room_templates rt
      JOIN workshop.templates t ON t.id = rt.template_id
      JOIN workshop.template_versions v ON v.template_id = t.id
      WHERE rt.room_id = ${roomId} AND t.kind = 'post' AND t.archived_at IS NULL
      ORDER BY t.id, v.n DESC`;
  }

  /** 검사 결과를 남긴다. 같은 판 × 템플릿 버전은 한 번 (처리기가 두 번 불려도) */
  async recordCheck(
    spaceId: string,
    itemVersionId: string,
    templateVersionId: string,
    issues: readonly { code: string; message: string }[],
  ): Promise<void> {
    await this.sql`
      INSERT INTO workshop.version_checks (id, space_id, item_version_id, template_version_id, issues)
      VALUES (${Template.newId()}, ${spaceId}, ${itemVersionId}, ${templateVersionId},
        ${this.sql.json(issues as never)})
      ON CONFLICT (item_version_id, template_version_id) DO NOTHING`;
  }
}

// workshop.template_proposals ↔ TemplateProposal
export class TemplateProposalRepository extends TableRepository<
  TemplateProposalRow,
  TemplateProposal
> {
  protected readonly table = templateProposals;
  protected readonly noun = '템플릿 제안';

  protected toEntity(row: TemplateProposalRow): TemplateProposal {
    return TemplateProposal.restore(row);
  }

  /** 이 작업이 이 템플릿에 낸 제안이 이미 있나 (작업 × 템플릿마다 하나) */
  has(roomId: string, templateId: string): Promise<boolean> {
    return this.exists(templateProposals, { room_id: roomId, template_id: templateId });
  }
}
