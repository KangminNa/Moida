import { Injectable } from '@nestjs/common';
import {
  Actor,
  type ApprovedActor,
  type ApprovedCall,
  BaseCapability,
  type CapabilityEffect,
  type CapabilityTarget,
} from '../../platform';
import { Issue } from './issue';
import { PublishIssueInput } from './issue.input';
import { IssueQuery } from './issue.query';
import { IssueService } from './issue.service';

// 호 발행 능력 (Moida 2 S1): MCP blog_issue_publish { request_id, issue_id, note? }. 호 전체를 한 번에 공개한다 (2차 6단계).
// 대상 버전은 호의 지금 버전. 승인되면 runApproved → IssueService.publishApproved, 결과는 blog.issue.published · publish_failed
@Injectable()
export class IssuePublishCapability extends BaseCapability<PublishIssueInput> {
  readonly name = Issue.ACTION;
  readonly effects: readonly CapabilityEffect[] = ['publish'];
  readonly scope = Actor.WRITE;
  readonly inputSchema = {
    properties: { issue_id: { type: 'string', format: 'uuid' } },
    required: ['issue_id'],
  };

  constructor(
    private readonly issues: IssueQuery,
    private readonly service: IssueService,
  ) {
    super();
  }

  input(raw: unknown): PublishIssueInput {
    return PublishIssueInput.from(raw);
  }

  override async target(actor: Actor, input: PublishIssueInput): Promise<CapabilityTarget> {
    return {
      kind: 'issue',
      id: input.id,
      version: await this.issues.publishVersion(actor, input.id),
    };
  }

  override async runApproved(actor: ApprovedActor, call: ApprovedCall): Promise<void> {
    await this.service.publishApproved(actor, call.target.id, call.target.version);
  }
}
