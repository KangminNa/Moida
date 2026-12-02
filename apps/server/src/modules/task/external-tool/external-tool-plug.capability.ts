import { Injectable } from '@nestjs/common';
import {
  Actor,
  type ApprovedActor,
  type ApprovedCall,
  BaseCapability,
  BaseRequest,
  type CapabilityEffect,
  type CapabilityTarget,
} from '../../platform';
import { ExternalTool } from './external-tool';
import { ExternalToolQuery } from './external-tool.query';

/** MCP task_tool_plug의 도구 */
class PlugToolInput extends BaseRequest {
  private constructor(readonly toolId: string) {
    super();
  }

  static from(raw: unknown): PlugToolInput {
    return BaseRequest.read(raw, (f) => new PlugToolInput(f.uuid('tool_id')));
  }
}

// 외부 도구 붙이기 능력 (Moida 2 S1): MCP task_tool_plug { request_id, tool_id, note? }. propose_tool로 제안한 도구를 붙이자고
// 관리자에게 올린다. 권한을 넓히는 일이라 늘 관리자 승인이다 (효과 grant). 대상 버전은 제안의 지금 버전.
// 승인 · 반려 뒤 일은 ExternalToolPlugHandler가 결재 이벤트로 함께 한다 (반려면 제안을 지운다): runApproved는 할 일이 없다
@Injectable()
export class ExternalToolPlugCapability extends BaseCapability<PlugToolInput> {
  readonly name = ExternalTool.PLUG;
  readonly effects: readonly CapabilityEffect[] = ['grant'];
  readonly scope = Actor.AGENT;
  readonly inputSchema = {
    properties: { tool_id: { type: 'string', format: 'uuid' } },
    required: ['tool_id'],
  };

  constructor(private readonly tools: ExternalToolQuery) {
    super();
  }

  input(raw: unknown): PlugToolInput {
    return PlugToolInput.from(raw);
  }

  override async target(actor: Actor, input: PlugToolInput): Promise<CapabilityTarget> {
    return {
      kind: 'external_tool',
      id: input.toolId,
      version: await this.tools.proposedVersion(actor, input.toolId),
    };
  }

  override async runApproved(_actor: ApprovedActor, _call: ApprovedCall): Promise<void> {}
}
