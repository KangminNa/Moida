import {
  BaseRequest,
  type ColumnReaders,
  type RequestFields,
  type Unchecked,
} from '../../platform';
import { POST_STATUS, type PostRow } from '../blog.tables';
import { Post } from './post';
import { PostContent } from './post-content';
import { SlugPolicy } from './slug.policy';

// 글 입력의 모양. 뜻(태그 정리, 정렬 값, 주소의 모양과 겹침)은 Post와 SlugPolicy가 검사한다.
// 제목·본문은 글의 칸이 아니라 판의 내용이라 칸 목록(COLUMNS) 밖에서 읽는다.

/** 주소의 글 id를 본문과 함께 읽는다 (본문이 객체가 아니면 그대로 두어 "객체여야 해요"로 알린다) */
function withId(id: string, body: unknown): unknown {
  return typeof body === 'object' && body !== null && !Array.isArray(body) ? { ...body, id } : body;
}

/** 편집기가 정하는 칸. 칸 하나에 한 줄이다. 주소를 보내지 않으면 새 글은 제목에서 만들고, 고칠 때는 지금 주소 그대로 */
const COLUMNS: ColumnReaders<PostRow> = {
  tags: (f, n) => f.optionalTextList(n, Post.TAGS_MAX, Post.TAG_MAX) ?? [],
  slug: (f, n) => f.optionalText(n, SlugPolicy.MAX) ?? undefined,
  align: (f, n) => f.optionalText(n, 10) ?? 'left',
};

/** 편집기는 태그와 정렬을 늘 함께 저장한다: 보내지 않으면 태그는 비고 정렬은 left다 */
function editorColumns(f: RequestFields): Partial<Unchecked<PostRow>> {
  return { tags: [], align: 'left', ...f.columns(COLUMNS) };
}

/** AI 도구가 정하는 칸. 태그를 보내지 않으면 고칠 때 지금 태그 그대로 (주소·정렬은 건드리지 않는다) */
const DRAFT_COLUMNS: ColumnReaders<PostRow> = {
  tags: (f, n) => f.optionalTextList(n, Post.TAGS_MAX, Post.TAG_MAX) ?? undefined,
};

/** 새 글 (POST /api/posts). requestId: 같은 요청이 두 번 와도 글은 하나 */
export class CreatePostInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly title: string,
    readonly body: string,
    readonly fields: Partial<Unchecked<PostRow>>,
    /** 넣을 앱 (스토어 1단계). 없으면 앱에 없는 글로 시작한다 */
    readonly appId: string | null,
  ) {
    super();
  }

  /** 제목은 꼭 있어야 한다. 칸 순서대로 읽어 틀린 칸이 그 순서로 모인다 */
  static from(raw: unknown): CreatePostInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new CreatePostInput(
          f.uuid('requestId'),
          f.text('title', PostContent.TITLE_MAX),
          f.optionalText('body', PostContent.BODY_MAX) ?? '',
          editorColumns(f),
          menuOf(f, raw, 'appId') ?? null,
        ),
    );
  }
}

/** 고쳐 쓰기 (PUT /api/posts/:id). version: 불러올 때의 글 버전 */
export class SavePostInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly version: number,
    readonly title: string,
    readonly body: string,
    readonly changes: Partial<Unchecked<PostRow>>,
  ) {
    super();
  }

  static from(id: string, raw: unknown): SavePostInput {
    return BaseRequest.read(
      withId(id, raw),
      (f) =>
        new SavePostInput(
          f.uuid('id'),
          f.version(),
          f.text('title', PostContent.TITLE_MAX),
          f.optionalText('body', PostContent.BODY_MAX) ?? '',
          editorColumns(f),
        ),
    );
  }
}

/** 공개 범위 바꾸기 (POST /api/posts/:id/status) */
export class PostStatusInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly version: number,
    readonly status: string,
  ) {
    super();
  }

  static from(id: string, raw: unknown): PostStatusInput {
    return BaseRequest.read(
      withId(id, raw),
      (f) => new PostStatusInput(f.uuid('id'), f.version(), f.text('status', 20)),
    );
  }
}

/**
 * 휴지통으로 보내기·되살리기 (DELETE /api/posts/:id, POST /api/posts/:id/restore).
 * platform의 VersionInput은 본문이 없어도 펼쳐 읽어서, 본문 없는 DELETE의 "(본문) 객체여야 해요"가 사라지므로 따로 둔다.
 */
export class PostVersionInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly version: number,
  ) {
    super();
  }

  static from(id: string, raw: unknown): PostVersionInput {
    return BaseRequest.read(
      withId(id, raw),
      (f) => new PostVersionInput(f.uuid('id'), f.version()),
    );
  }
}

/** 글 목록 (GET /api/posts?status=&cursor=&app=&menu=&outside=1). status: draft · published · unlisted · trash, 없으면 휴지통 말고 전부 */
export class ListPostsInput extends BaseRequest {
  static readonly TRASH = 'trash';
  private static readonly FILTERS: readonly string[] = [...POST_STATUS, ListPostsInput.TRASH];
  private static readonly CURSOR = /^(\d{4}-\d{2}-\d{2}T[\d:.]+Z)\|([0-9a-f-]{36})$/;

  private constructor(
    readonly status: string | null,
    /** 이 시각·id보다 앞(더 오래된) 글부터 */
    readonly before: readonly [Date, string] | null,
    /** 이 메뉴(주소)에 올린 글만 (2차 6단계, 공개 앱의 /<앱>/m/<주소>). 메뉴 주소는 앱 안에서 하나라 app과 함께 */
    readonly menu: string | null = null,
    /** 이 앱(주소)에 든 글만 (스토어 1단계, 앱 첫 화면) */
    readonly app: string | null = null,
    /** 앱에 넣지 않은 글만 (2026-11-28 보관함 정리: 콘솔 글 목록은 앱 밖 글 · 휴지통) */
    readonly outside = false,
  ) {
    super();
  }

  static from(query: unknown): ListPostsInput {
    return BaseRequest.read(query, (f) => {
      const menu = f.optionalText('menu', 200);
      const app = f.optionalText('app', 200);
      const status = f.optionalText('status', 20);
      const outside = f.optionalText('outside', 1) === '1';
      if (outside && app !== null) f.reject('outside', 'app과 함께 쓰지 않아요');
      if (status !== null && !ListPostsInput.FILTERS.includes(status))
        f.reject('status', `${ListPostsInput.FILTERS.join(' · ')} 중 하나예요`);
      const cursor = f.optionalText('cursor', 200);
      const decoded = cursor ? Buffer.from(cursor, 'base64url').toString() : '';
      const match = ListPostsInput.CURSOR.exec(decoded);
      if (cursor && !match) f.reject('cursor', '앞 쪽 응답의 next 값을 그대로 보내 주세요');
      return new ListPostsInput(
        status,
        match?.[1] && match[2] ? [new Date(match[1]), match[2]] : null,
        menu,
        app,
        outside,
      );
    });
  }

  /** 다음 쪽을 부를 값: 이 쪽의 마지막 글 */
  static cursorAfter(at: Date, id: string): string {
    return Buffer.from(`${at.toISOString()}|${id}`).toString('base64url');
  }
}

/** 글 하나 (GET /api/posts/:id, MCP `blog_get_post`) */
export class ReadPostInput extends BaseRequest {
  private constructor(readonly id: string) {
    super();
  }

  static from(id: string): ReadPostInput {
    return BaseRequest.read({ id }, (f) => new ReadPostInput(f.uuid('id')));
  }

  static fromTool(raw: unknown): ReadPostInput {
    return BaseRequest.read(raw, (f) => new ReadPostInput(f.uuid('post_id')));
  }
}

/**
 * AI 도구의 초안 저장 (MCP `blog_save_draft`). post_id가 없으면 새 초안, 있으면 그 초안을 고친다.
 * 고칠 때는 base_version이 꼭 있어야 한다: 없으면 사람이 그사이 고친 내용을 AI가 모르고 덮을 수 있다.
 */
export class SaveDraftInput extends BaseRequest {
  private static readonly REQUEST_ID_MAX = 200;

  private constructor(
    readonly requestId: string,
    readonly postId: string | null,
    readonly baseVersion: number | null,
    readonly title: string,
    readonly body: string,
    readonly changes: Partial<Unchecked<PostRow>>,
    /** 올릴 메뉴 (2차 6단계, blog_menus의 id). 보내지 않으면 그대로, null은 메뉴에서 빼기 */
    readonly menuId: string | null | undefined = undefined,
    /** 넣을 호 (blog_menus의 issues). 보내지 않으면 그대로, null은 호에서 빼기 */
    readonly issueId: string | null | undefined = undefined,
    /** 넣을 앱 (스토어 2단계, 메뉴 없이). 메뉴와 함께면 그 메뉴의 앱이어야 한다. 보내지 않으면 그대로, null은 앱에서 빼기 */
    readonly appId: string | null | undefined = undefined,
  ) {
    super();
  }

  static from(raw: unknown): SaveDraftInput {
    return BaseRequest.read(raw, (f) => {
      const editing = f.optionalText('post_id', 36) !== null;
      return new SaveDraftInput(
        f.text('request_id', SaveDraftInput.REQUEST_ID_MAX),
        editing ? f.uuid('post_id') : null,
        editing ? f.version('base_version') : null,
        f.text('title', PostContent.TITLE_MAX),
        f.text('body_md', PostContent.BODY_MAX),
        f.columns(DRAFT_COLUMNS),
        menuOf(f, raw, 'menu_id'),
        menuOf(f, raw, 'issue_id'),
        menuOf(f, raw, 'app_id'),
      );
    });
  }
}

/** 메뉴 · 호 · 앱 칸: 보내지 않으면 undefined(그대로), null은 빼기 */
function menuOf(f: RequestFields, raw: unknown, name: string): string | null | undefined {
  const body = (raw ?? {}) as Record<string, unknown>;
  if (!(name in body)) return undefined;
  return body[name] === null ? null : f.uuid(name);
}

/**
 * POST /api/posts/:id/menu: 앱 · 메뉴에 올리기 · 빼기 (2차 6단계 · 스토어 1단계, 관리자). 본 version을 함께 보낸다.
 * appId: 메뉴 없이 앱만 (null은 앱에서 빼기, 보내지 않으면 지금 앱 그대로). 메뉴를 주면 앱은 그 메뉴의 앱이다
 */
export class PostMenuInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly version: number,
    readonly menuId: string | null,
    readonly appId: string | null | undefined,
  ) {
    super();
  }

  static from(id: string, raw: unknown): PostMenuInput {
    return BaseRequest.read(withId(id, raw), (f) => {
      const menuId = menuOf(f, raw, 'menuId');
      if (menuId === undefined) f.reject('menuId', '메뉴 id나 null이어야 해요');
      return new PostMenuInput(f.uuid('id'), f.version(), menuId ?? null, menuOf(f, raw, 'appId'));
    });
  }
}

/** 주인이 승인한 공개(글 · 호): 일꾼이 꺼낸 task.approval.granted의 내용. blog는 task를 모르므로 값으로만 읽는다 */
export class ApprovedPublishInput extends BaseRequest {
  private constructor(
    readonly approvalId: string,
    readonly action: string,
    readonly decidedBy: string,
    /** 결재의 대상 (글 · 호 · 앱 코드의 앱, 스토어 1-6b) */
    readonly targetId: string,
    readonly targetVersion: number,
  ) {
    super();
  }

  static from(data: Readonly<Record<string, unknown>>): ApprovedPublishInput {
    return BaseRequest.read(
      data,
      (f) =>
        new ApprovedPublishInput(
          f.uuid('approvalId'),
          f.text('action', 100),
          f.uuid('decidedBy'),
          f.uuid('targetId'),
          f.integer('targetVersion', 0, 2_147_483_647),
        ),
    );
  }
}

/** 주소로 글 하나 (GET /api/posts/by-slug/:slug) */
export class PostSlugInput extends BaseRequest {
  private constructor(readonly slug: string) {
    super();
  }

  static from(slug: string): PostSlugInput {
    return BaseRequest.read(
      { slug },
      (f) => new PostSlugInput(f.text('slug', SlugPolicy.MAX).normalize('NFC').toLowerCase()),
    );
  }
}

/**
 * AI 도구의 글 목록 (MCP `blog_posts`, 2026-12-01): 앱 데이터 도구처럼 고를 줄을 찾는다.
 * 기본은 임시 글만 (발행 승인을 올릴 글). app_id · menu_id · 고친 때(since · until)로 좁힌다
 */
export class ToolPostsInput extends BaseRequest {
  static readonly LIMIT = 50;

  private constructor(
    readonly draftsOnly: boolean,
    readonly appId: string | null,
    readonly menuId: string | null,
    readonly since: Date | null,
    readonly until: Date | null,
    readonly limit: number,
  ) {
    super();
  }

  static from(raw: unknown): ToolPostsInput {
    return BaseRequest.read(raw, (f) => {
      const body = (raw ?? {}) as Record<string, unknown>;
      return new ToolPostsInput(
        'drafts_only' in body ? f.boolean('drafts_only') : true,
        menuOf(f, raw, 'app_id') ?? null,
        menuOf(f, raw, 'menu_id') ?? null,
        f.optionalDate('since'),
        f.optionalDate('until'),
        f.optionalInteger('limit', 1, ToolPostsInput.LIMIT) ?? 20,
      );
    });
  }
}

/**
 * 앱 관리 › 글의 한꺼번에 (2026-12-01, POST /api/posts/bulk, 관리자만): 고른 비공개 글을 공개하거나 휴지통으로.
 * { ids: 글 id 100개까지, action: publish · trash }
 */
export class BulkPostsInput extends BaseRequest {
  static readonly ACTIONS: readonly string[] = ['publish', 'trash'];
  private static readonly MAX = 100;
  private static readonly ID = /^[0-9a-f-]{36}$/i;

  private constructor(
    readonly ids: readonly string[],
    readonly action: string,
  ) {
    super();
  }

  static from(raw: unknown): BulkPostsInput {
    return BaseRequest.read(raw, (f) => {
      const ids = f.optionalTextList('ids', BulkPostsInput.MAX, 36) ?? [];
      if (ids.length === 0) f.reject('ids', '글을 골라 주세요');
      if (ids.some((id) => !BulkPostsInput.ID.test(id))) f.reject('ids', '맞지 않는 글 id예요');
      const action = f.text('action', 20);
      if (!BulkPostsInput.ACTIONS.includes(action))
        f.reject('action', 'publish · trash 중 하나예요');
      return new BulkPostsInput([...new Set(ids)], action);
    });
  }
}
