import { Injectable, type OnModuleInit } from '@nestjs/common';
import { CapabilityRegistry, CoreWorkers } from '../platform';
import { LeadReviewRoundsCapability } from './agent/lead-tune.capability';
import { ModaApproveHandler } from './approval/moda-approve.handler';
import { CapabilityService } from './capability/capability.service';
import { CapabilityApprovedHandler } from './capability/capability-approved.handler';
import { ExternalToolPlugCapability } from './external-tool/external-tool-plug.capability';

// 능력 부르기 · 승인 뒤 실행 (Moida 2 S1, docs/운영.md 8.1)을 모듈에 잇는다 (task.module이 길어지지 않게 TaskSkills처럼 따로).
// 능력은 가진 모듈이 platform CapabilityRegistry에 등록하고, MCP 도구는 mcp가 등록부에서 만들어 CapabilityService로 부른다
@Injectable()
export class TaskCapabilities implements OnModuleInit {
  /** 모듈의 providers에 펼치는 것 */
  static readonly PROVIDERS = [
    TaskCapabilities,
    CapabilityService,
    CapabilityApprovedHandler,
    ExternalToolPlugCapability,
    LeadReviewRoundsCapability,
    ModaApproveHandler,
  ] as const;
  /** mcp가 능력 도구를 만들 때 부르는 것 */
  static readonly EXPORTS = [CapabilityService] as const;

  constructor(
    private readonly workers: CoreWorkers,
    private readonly approved: CapabilityApprovedHandler,
    private readonly capabilities: CapabilityRegistry,
    private readonly toolPlug: ExternalToolPlugCapability,
    private readonly reviewRounds: LeadReviewRoundsCapability,
    private readonly modaApproves: ModaApproveHandler,
  ) {}

  onModuleInit(): void {
    this.workers.on(CapabilityApprovedHandler.TOPIC, this.approved);
    // 승인한 능력은 여기서 실행한다: 에이전트가 뜰 때 받는 쪽이 있어야 한다
    this.workers.expect(CapabilityApprovedHandler.TOPIC);
    // task가 가진 승인 동작: 외부 도구 붙이기 (권한을 넓히는 일이라 늘 관리자 승인)
    this.capabilities.register(this.toolPlug);
    // Moda가 정하고 알리는 품질 칸 (효과 tune, D1)
    this.capabilities.register(this.reviewRounds);
    // 일 안의 승인은 Moda가 바로 정한다 (ModaApprove, 2026-12-07)
    this.workers.on(ModaApproveHandler.TOPIC, this.modaApproves);
  }
}
