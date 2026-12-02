import { Injectable } from '@nestjs/common';
import {
  Actor,
  type ApprovedActor,
  type ApprovedCall,
  BaseCapability,
  type CapabilityEffect,
  type CapabilityTarget,
} from '../../platform';
import { ReadPostInput } from './post.input';
import { PostQuery } from './post.query';
import { PostService } from './post.service';
import { PostPublish } from './post-publish.policy';

// 글 공개 능력 (Moida 2 S1, docs/운영.md 8.1): MCP blog_post_publish { request_id, post_id, note? }.
// 효과가 publish라 부르면 늘 승인 대기다. 대상 버전은 여기서 글의 지금 버전으로 정한다 (AI가 적지 않는다).
// 승인되면 task의 CapabilityApprovedHandler가 runApproved를 부르고, 결과는 지금처럼 blog.post.published · publish_failed로 간다.
// 서버가 올린 같은 동작의 승인(대화의 글 공개, PostApproval)도 같은 길로 실행된다 (입력 없이 대상만)
@Injectable()
export class PostPublishCapability extends BaseCapability<ReadPostInput> {
  readonly name = PostPublish.ACTION;
  readonly effects: readonly CapabilityEffect[] = ['publish'];
  readonly scope = Actor.WRITE;
  readonly inputSchema = {
    properties: { post_id: { type: 'string', format: 'uuid' } },
    required: ['post_id'],
  };

  constructor(
    private readonly posts: PostQuery,
    private readonly service: PostService,
  ) {
    super();
  }

  input(raw: unknown): ReadPostInput {
    return ReadPostInput.fromTool(raw);
  }

  override async target(actor: Actor, input: ReadPostInput): Promise<CapabilityTarget> {
    return {
      kind: 'post',
      id: input.id,
      version: await this.posts.publishVersion(actor, input.id),
    };
  }

  /** 승인한 대상 그대로: 그사이 글이 바뀌었으면 공개하지 않고 바뀐 버전을 실패 결과에 싣는다 (PostPublish) */
  override async runApproved(actor: ApprovedActor, call: ApprovedCall): Promise<void> {
    await this.service.publishApproved(actor, call.target.id, call.target.version);
  }
}
