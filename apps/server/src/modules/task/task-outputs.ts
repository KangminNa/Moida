import { DraftOutputQuery } from './output/draft-output.query';
import { OutputController } from './output/output.api';
import { OutputPolicy } from './output/output.policy';
import { OutputQuery } from './output/output.query';
import { OutputService } from './output/output.service';
import { OutputPurgeJob } from './output/output-purge.job';
import { OutputShareController } from './output-share/output-share.api';
import { OutputShareQuery } from './output-share/output-share.query';
import { OutputShareService } from './output-share/output-share.service';

// 결과물 · 공유 링크 · 시안 읽기 (task.module이 길어지지 않게 TaskSources처럼 목록만).
// 결과물의 공간 한도 · 디스크 여유는 MOIDA_OUTPUTS_MAX_GB · MOIDA_DISK_RESERVE_GB (OutputPolicy.fromEnv)
// biome-ignore lint/complexity/noStaticOnlyClass: 모듈에 펼칠 목록 하나
export class TaskOutputs {
  static readonly PROVIDERS = [
    { provide: OutputPolicy, useFactory: () => OutputPolicy.fromEnv() },
    OutputQuery,
    OutputService,
    OutputShareQuery,
    OutputShareService,
    // 시안 고르기 (docs/운영.md 13.4, P4): 시안 결과물 읽기
    DraftOutputQuery,
    OutputPurgeJob,
  ] as const;
  static readonly CONTROLLERS = [OutputController, OutputShareController] as const;
}
