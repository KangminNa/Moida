import { Injectable, type OnModuleInit } from '@nestjs/common';
import { CoreWorkers } from '../platform';
import { CapabilityService } from './capability/capability.service';
import { CapabilityApprovedHandler } from './capability/capability-approved.handler';

// 능력 부르기 · 승인 뒤 실행 (Moida 2 S1, docs/운영.md 8.1)을 모듈에 잇는다 (task.module이 길어지지 않게 TaskSkills처럼 따로).
// 능력은 가진 모듈이 platform CapabilityRegistry에 등록하고, MCP 도구는 mcp가 등록부에서 만들어 CapabilityService로 부른다
@Injectable()
export class TaskCapabilities implements OnModuleInit {
  /** 모듈의 providers에 펼치는 것 */
  static readonly PROVIDERS = [
    TaskCapabilities,
    CapabilityService,
    CapabilityApprovedHandler,
  ] as const;
  /** mcp가 능력 도구를 만들 때 부르는 것 */
  static readonly EXPORTS = [CapabilityService] as const;

  constructor(
    private readonly workers: CoreWorkers,
    private readonly approved: CapabilityApprovedHandler,
  ) {}

  onModuleInit(): void {
    this.workers.on(CapabilityApprovedHandler.TOPIC, this.approved);
    // 승인한 능력은 여기서 실행한다: 에이전트가 뜰 때 받는 쪽이 있어야 한다
    this.workers.expect(CapabilityApprovedHandler.TOPIC);
  }
}
