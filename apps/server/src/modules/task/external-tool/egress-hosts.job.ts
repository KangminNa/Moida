import { Injectable } from '@nestjs/common';
import { BaseJob, SystemActor } from '../../platform';
import { EgressHostsGateway } from './egress-hosts.gateway';
import { ExternalToolQuery } from './external-tool.query';

// 켜진 원격 MCP의 호스트를 나가는 프록시의 파일에 맞춘다 (2026-12-12 MCP 자동 허용). 30초마다, 바뀌었을 때만 쓴다.
// MCP를 붙이고 켜는 일은 관리자가 한다(원칙 7): 그 결정을 프록시 허용으로 이어 쓴다. 끄거나 지우면 다음 차례에 빠진다
@Injectable()
export class EgressHostsJob extends BaseJob {
  static readonly EVERY_MS = 30_000;
  readonly name = 'task.egress-hosts';

  constructor(
    private readonly query: ExternalToolQuery,
    private readonly gateway: EgressHostsGateway,
  ) {
    super();
  }

  async run(): Promise<void> {
    await this.gateway.publish(await this.query.egressHosts(new SystemActor()));
  }
}
