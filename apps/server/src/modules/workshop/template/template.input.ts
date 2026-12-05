import { BaseRequest, type RequestFields } from '../../platform';
import type { TemplateVersionRow } from '../workshop.tables';

// 템플릿 입력 (작업장 W4a, docs/작업장.md 15.1). 칸의 뜻(종류마다 쓰는 칸 · 규칙 모양)은 엔티티 · TemplateRules가 본다

/** 버전 하나의 내용 (안내 · 규칙, 카드뉴스는 html · css · 크기, 화면은 css) */
class TemplateContent {
  static read(
    f: RequestFields,
  ): Pick<TemplateVersionRow, 'guide' | 'rules' | 'html' | 'css' | 'width' | 'height'> {
    return {
      guide: f.optionalText('guide', 8000) ?? '',
      rules: f.optionalRecord('rules'),
      html: f.optionalText('html', 200_000),
      css: f.optionalText('css', 50_000),
      width: f.optionalInteger('width', 100, 4000),
      height: f.optionalInteger('height', 100, 4000),
    };
  }
}

/** 새 템플릿과 첫 버전 (POST api/templates) */
export class TemplateCreateInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly kind: string,
    readonly name: string,
    readonly projectId: string | null,
    readonly content: ReturnType<typeof TemplateContent.read>,
  ) {
    super();
  }

  static from(raw: unknown): TemplateCreateInput {
    return BaseRequest.read(raw, (f) => {
      const projectId = f.optionalText('projectId', 36);
      if (projectId !== null && !/^[0-9a-f-]{36}$/i.test(projectId))
        f.reject('projectId', 'uuid여야 해요');
      return new TemplateCreateInput(
        f.text('requestId', 200),
        f.text('kind', 10),
        f.text('name', 60),
        projectId,
        TemplateContent.read(f),
      );
    });
  }
}

/** 새 버전 (POST api/templates/:id/versions). baseN은 본 마지막 버전 */
export class TemplateVersionInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly baseN: number,
    readonly content: ReturnType<typeof TemplateContent.read>,
    readonly note: string,
  ) {
    super();
  }

  static from(id: string, raw: unknown): TemplateVersionInput {
    return BaseRequest.read(
      { ...(raw as object), id },
      (f) =>
        new TemplateVersionInput(
          f.uuid('id'),
          f.integer('baseN', 0, 1_000_000),
          TemplateContent.read(f),
          f.optionalText('note', 300) ?? '',
        ),
    );
  }
}

/** 보관하기 · 되돌리기 (POST api/templates/:id/archive) */
export class TemplateArchiveInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly version: number,
    readonly archived: boolean,
  ) {
    super();
  }

  static from(id: string, raw: unknown): TemplateArchiveInput {
    return BaseRequest.read(
      { ...(raw as object), id },
      (f) => new TemplateArchiveInput(f.uuid('id'), f.version(), f.boolean('archived')),
    );
  }
}

/** 작업이 쓸 템플릿 (PUT api/rooms/:id/templates { templateIds }): 세 개까지, 겹치지 않게 */
export class RoomTemplatesInput extends BaseRequest {
  static readonly MAX = 3;

  private constructor(
    readonly roomId: string,
    readonly templateIds: readonly string[],
  ) {
    super();
  }

  static from(roomId: string, raw: unknown): RoomTemplatesInput {
    return BaseRequest.read({ ...(raw as object), roomId }, (f) => {
      const ids = f.optionalTextList('templateIds', RoomTemplatesInput.MAX, 36) ?? [];
      if (ids.some((id) => !/^[0-9a-f-]{36}$/i.test(id)))
        f.reject('templateIds', 'uuid 목록이어야 해요');
      if (new Set(ids).size !== ids.length) f.reject('templateIds', '겹치는 템플릿이 있어요');
      return new RoomTemplatesInput(f.uuid('roomId'), ids);
    });
  }
}

/** 템플릿 하나 읽기 (MCP room_template { template_id }) */
export class TemplateToolInput extends BaseRequest {
  private constructor(readonly templateId: string) {
    super();
  }

  static fromTool(raw: unknown): TemplateToolInput {
    return BaseRequest.read(raw, (f) => new TemplateToolInput(f.uuid('template_id')));
  }
}

/** 회고의 템플릿 제안 (MCP template_propose) */
export class TemplateProposeInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly templateId: string,
    readonly baseN: number,
    readonly guide: string,
    readonly rules: Readonly<Record<string, unknown>>,
    readonly reason: string,
  ) {
    super();
  }

  static fromTool(raw: unknown): TemplateProposeInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new TemplateProposeInput(
          f.text('request_id', 200),
          f.uuid('template_id'),
          f.integer('base_n', 1, 1_000_000),
          f.optionalText('guide', 8000) ?? '',
          f.optionalRecord('rules'),
          f.text('reason', 1000),
        ),
    );
  }
}

/** 주소의 템플릿 id (GET api/templates/:id) */
export class TemplateIdInput extends BaseRequest {
  private constructor(readonly id: string) {
    super();
  }

  static from(id: string): TemplateIdInput {
    return BaseRequest.read({ id }, (f) => new TemplateIdInput(f.uuid('id')));
  }
}
