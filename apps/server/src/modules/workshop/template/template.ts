import {
  BaseEntity,
  type ColumnRules,
  Conflict,
  DomainEvent,
  RuleViolation,
  TableEntity,
  ValueList,
} from '../../platform';
import {
  TEMPLATE_KIND,
  type TemplateNew,
  type TemplateRow,
  type TemplateVersionByKind,
  type TemplateVersionNew,
  type TemplateVersionRow,
} from '../workshop.tables';
import { TemplateRules } from './template-rules.policy';
import { TemplateSlots } from './template-slots.policy';

// 템플릿 하나 (workshop.templates + template_versions, W4a, docs/작업장.md 15.1): 결과물 종류마다의 틀.
// 글(post)은 guide(톤 · 구조 · 잘 된 예)와 기계 검사 규칙, 카드뉴스(card)는 그 위에 슬롯 HTML · 토큰 CSS · 크기, 화면(screen)은 guide와 토큰 CSS.
// 내용은 버전에만 있고 버전은 추가만 한다 (원칙 2). 새 버전은 본 버전(baseN) 위에서만: 그사이 바뀌었으면 409 template_moved
export class Template extends TableEntity<TemplateRow, TemplateNew> {
  static readonly CHANGED = 'workshop.template.changed';
  static readonly GUIDE_MAX = 8000;
  private added: TemplateVersionNew | null = null;

  private static readonly RULES: ColumnRules<TemplateRow> = {
    name: (v) => {
      const name = String(v ?? '').trim();
      if (name.length < 1 || name.length > 60)
        throw new RuleViolation('이름은 1~60자예요').because('template_name');
      return name;
    },
    project_id: (v) => (v === null || v === undefined || v === '' ? null : String(v)),
  };

  static open(
    fields: { spaceId: string; kind: string; projectId: string | null },
    name: string,
    now: Date,
  ): Template {
    if (!ValueList.has(TEMPLATE_KIND, fields.kind))
      throw new RuleViolation(`종류는 ${TEMPLATE_KIND.join(' · ')} 중 하나예요`).because(
        'template_kind',
      );
    const template = new Template(
      {
        id: BaseEntity.newId(),
        space_id: fields.spaceId,
        project_id: null,
        kind: fields.kind,
        name: '',
        last_n: 0,
        archived_at: null,
        created_at: now,
      },
      true,
    );
    template.accept({ name, project_id: fields.projectId }, Template.RULES);
    return template;
  }

  static restore(row: TemplateRow): Template {
    return new Template(row);
  }

  get kind(): TemplateRow['kind'] {
    return this.row.kind;
  }

  get lastN(): number {
    return this.row.last_n;
  }

  get archived(): boolean {
    return this.row.archived_at !== null;
  }

  /** 이번 저장에 넣을 새 버전 (저장소의 saveParts) */
  get addedVersion(): TemplateVersionNew | null {
    return this.added;
  }

  /**
   * 새 버전. baseN은 쓴 쪽이 본 마지막 버전 (처음이면 0). 받아들인 제안이면 by agent · proposalId.
   * 카드뉴스의 html에는 data-slot 칸이 하나 이상 있어야 한다 (W4b가 채운다)
   */
  addVersion(
    baseN: number,
    content: Pick<TemplateVersionRow, 'guide' | 'rules' | 'html' | 'css' | 'width' | 'height'>,
    by: [TemplateVersionByKind, string | null],
    note: string,
    now: Date,
  ): void {
    if (this.archived) throw new RuleViolation('보관한 템플릿이에요').because('template_archived');
    if (baseN !== this.row.last_n)
      throw new Conflict(
        `템플릿이 그사이 v${this.row.last_n}이 됐어요. 새로 읽고 다시 써 주세요`,
      ).because('template_moved');
    const guide = content.guide.trim();
    if (guide.length > Template.GUIDE_MAX)
      throw new RuleViolation(`안내는 ${Template.GUIDE_MAX}자까지예요`).because('template_guide');
    if (note.length > 300) throw new RuleViolation('메모는 300자까지예요').because('template_note');
    const shape = this.shape(content);
    const n = this.row.last_n + 1;
    this.put('last_n', n);
    this.added = {
      id: BaseEntity.newId(),
      template_id: this.id,
      n,
      guide,
      rules: TemplateRules.of(content.rules).toJSON(),
      ...shape,
      by_kind: by[0],
      proposal_id: by[1],
      note: note.trim(),
      created_at: now,
    };
    this.touch();
  }

  /** 작업에 고를 수 있나: 보관하지 않았고, 버전이 있고, 프로젝트를 정했으면 그 프로젝트의 작업 */
  assertUsableIn(roomProjectId: string | null): void {
    if (this.archived) throw new RuleViolation('보관한 템플릿이에요').because('template_archived');
    if (this.row.last_n === 0)
      throw new RuleViolation('버전이 없는 템플릿이에요').because('template_empty');
    if (this.row.project_id !== null && this.row.project_id !== roomProjectId)
      throw new RuleViolation('다른 프로젝트의 템플릿이에요').because('template_project');
  }

  archive(archived: boolean, now: Date): void {
    this.put('archived_at', archived ? (this.row.archived_at ?? now) : null);
    this.touch();
  }

  /** 종류마다 쓰는 칸: 카드뉴스는 html · 크기가 꼭, 글은 html · css 없음, 화면은 css만 */
  private shape(
    c: Pick<TemplateVersionRow, 'html' | 'css' | 'width' | 'height'>,
  ): Pick<TemplateVersionNew, 'html' | 'css' | 'width' | 'height'> {
    const none = { html: null, css: null, width: null, height: null };
    if (this.row.kind === 'post') {
      if (c.html !== null || c.css !== null)
        throw new RuleViolation('글 템플릿에는 html · css가 없어요').because('template_shape');
      return none;
    }
    if (this.row.kind === 'screen') {
      if (c.html !== null)
        throw new RuleViolation('화면 템플릿은 css(토큰)만 받아요').because('template_shape');
      return { ...none, css: c.css };
    }
    if (c.html === null || c.width === null || c.height === null)
      throw new RuleViolation('카드뉴스 템플릿은 html · width · height가 있어야 해요').because(
        'template_shape',
      );
    if (TemplateSlots.of(c.html).empty)
      throw new RuleViolation('카드뉴스 html에 data-slot 칸이 하나도 없어요').because(
        'template_slots',
      );
    return { html: c.html, css: c.css, width: c.width, height: c.height };
  }

  private touch(): void {
    this.record(
      new DomainEvent(Template.CHANGED, 1, this.row.space_id, {
        templateId: this.id,
        n: this.row.last_n,
      }),
    );
  }
}
