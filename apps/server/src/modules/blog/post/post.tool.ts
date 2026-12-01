import { Injectable } from '@nestjs/common';
import { Actor, BaseTool } from '../../platform';
import { ReadPostInput, SaveDraftInput, ToolPostsInput } from './post.input';
import { PostQuery } from './post.query';
import { PostService } from './post.service';
import type { ToolDraftView, ToolPostListView, ToolPostView } from './post.view';
import { PostContent } from './post-content';

// AI 도구의 글 쓰기 (write 권한). 기기와 에이전트의 작업 토큰이 같은 도구를 쓴다.
// 초안까지만 쓴다. 공개와 공개된 글 고치기는 주인의 일이다 (Post가 막는다).
// 입력 모양을 바꾸면 스킬을 함께 고친다. 깨지는 변경은 새 도구 이름으로 (API설계 2장).
@Injectable()
export class BlogGetPostTool extends BaseTool {
  readonly name = 'blog_get_post';
  readonly scope = Actor.WRITE;
  readonly readOnly = true;
  readonly inputSchema = {
    properties: {
      post_id: { type: 'string', format: 'uuid' },
    },
    required: ['post_id'],
  };

  constructor(private readonly posts: PostQuery) {
    super();
  }

  /**
   * 쓰기 권한이 없어도 이 작업에 읽기를 허락받은 글이 있으면 연다 (대화의 참조 · 검수할 글, 2026-11-20).
   * 그 글만 읽힌다 (PostQuery.editable이 Actor.mayRead로 본다)
   */
  override allows(actor: Actor): boolean {
    return super.allows(actor) || actor.hasReadGrants();
  }

  async handle(actor: Actor, raw: unknown): Promise<ToolPostView> {
    return this.posts.editable(actor, ReadPostInput.fromTool(raw));
  }
}

@Injectable()
export class BlogSaveDraftTool extends BaseTool {
  readonly name = 'blog_save_draft';
  readonly scope = Actor.WRITE;
  readonly readOnly = false;
  override readonly idempotent = true;
  readonly inputSchema = {
    properties: {
      request_id: {
        type: 'string',
        maxLength: 200,
      },
      post_id: { type: 'string', format: 'uuid' },
      base_version: {
        type: 'integer',
        minimum: 1,
      },
      title: { type: 'string', maxLength: PostContent.TITLE_MAX },
      body_md: { type: 'string', maxLength: PostContent.BODY_MAX },
      tags: {
        type: 'array',
        items: { type: 'string', maxLength: 40 },
        maxItems: 20,
      },
      menu_id: {
        type: ['string', 'null'],
        format: 'uuid',
      },
      issue_id: {
        type: ['string', 'null'],
        format: 'uuid',
      },
      app_id: {
        type: ['string', 'null'],
        format: 'uuid',
      },
    },
    required: ['request_id', 'title', 'body_md'],
  };

  constructor(private readonly posts: PostService) {
    super();
  }

  async handle(actor: Actor, raw: unknown, site: string): Promise<ToolDraftView> {
    return (await this.posts.saveDraft(actor, SaveDraftInput.from(raw))).draftView(site);
  }
}

/**
 * 글 목록 (2026-12-01): 블로그도 앱 중 하나라 앱 데이터 도구처럼 줄을 찾는다. 기본은 임시 글만,
 * 대표 · 작가가 여기서 고른 글의 post_id · version으로 발행 승인(blog.post.publish)을 올린다
 */
@Injectable()
export class BlogPostsTool extends BaseTool {
  readonly name = 'blog_posts';
  readonly scope = Actor.WRITE;
  readonly readOnly = true;
  readonly inputSchema = {
    properties: {
      drafts_only: { type: 'boolean' },
      app_id: { type: 'string', format: 'uuid' },
      menu_id: { type: 'string', format: 'uuid' },
      since: { type: 'string', format: 'date-time' },
      until: { type: 'string', format: 'date-time' },
      limit: { type: 'integer', minimum: 1, maximum: ToolPostsInput.LIMIT },
    },
  };

  constructor(private readonly posts: PostQuery) {
    super();
  }

  handle(actor: Actor, raw: unknown): Promise<ToolPostListView> {
    return this.posts.forTool(actor, ToolPostsInput.from(raw));
  }
}
