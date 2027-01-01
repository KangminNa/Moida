import { Injectable } from '@nestjs/common';
import { BaseDueJob, SystemActor } from '../../platform';
import { RegistryCopyService } from './registry-copy.service';

// 공식 MCP 레지스트리의 사본을 하루에 한 번 맞춘다 (docs/MCP.md 13장)
@Injectable()
export class RegistryCopyJob extends BaseDueJob {
  readonly name = 'task.tool_catalog';

  constructor(private readonly copies: RegistryCopyService) {
    super();
  }

  run(now: Date): Promise<Date | null> {
    return this.copies.pull(new SystemActor(), now);
  }
}
