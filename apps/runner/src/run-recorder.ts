import type { AiStream } from './ai-tool';
import type { Job } from './job';
import type { JobLineage } from './job-lineage';
import type { LineagePlace, LineageStore } from './lineage-store';
import type { RunLog } from './redactor';

// 세션 키마다 CLI 세션 재개 (기획서 결정 2026-11-17). JobRun의 앞뒤에서 부른다. 서버에는 아무것도 보내지 않는다.
//   시작(begin)  세션 키의 고정 자리를 잡고(세션을 남기는 엔진 · 일만), 앞 실행의 CLI 세션을 재개할지 정한다
//   끝(remember) CLI가 끝난 뒤 고정 자리에 이번 CLI 세션을 남긴다. 남기지 못해도 일은 실패시키지 않는다
// 세션 키가 없는 일(next_jobs에 run이 없는 일, 작업 토큰이 없는 일)은 아무것도 하지 않는다.
export class RunRecorder {
  private place: LineagePlace | null = null;
  private lineage: JobLineage | null = null;

  constructor(
    private readonly store: LineageStore,
    /** 엔진이 CLI 세션을 남기고 재개하는가 (EngineAdapter.resumes) */
    private readonly resumes: boolean,
    private readonly log: RunLog,
  ) {}

  /** 세션 키가 있는 일이면 이번 실행(재개할 세션)을 실은 일. 아니면 그대로 */
  async begin(job: Job): Promise<Job> {
    const lineage = job.lineage;
    if (lineage === null || job.runToken === null) return job;
    if (lineage.keep && this.resumes)
      this.place = await this.store.claim(lineage.key).catch((error: Error) => {
        this.log.info(`${job.taskId}: 세션 키의 자리를 잡지 못해 새로 시작해요: ${error.message}`);
        return null;
      });
    const resumeFrom = (await this.place?.resumable(lineage.candidate)) ?? null;
    this.lineage = lineage.started(resumeFrom);
    return job.withLineage(this.lineage);
  }

  /** begin이 정한 이번 실행을 다시 실은 일 (단계가 지시문을 새로 만들 때) */
  onto(job: Job): Job {
    return this.lineage === null ? job : job.withLineage(this.lineage);
  }

  /** 세션 키의 고정 자리. 잡지 않았으면 null (임시 자리에서 새로) */
  get kept(): LineagePlace | null {
    return this.place;
  }

  /**
   * 끝: 고정 자리에 이번 CLI 세션을 남긴다. endedOk: CLI가 잘 끝났거나 승인 · 위임으로 기다리게 되어 끈 것
   * (다음 실행이 재개해도 되는 세션)
   */
  async remember(stream: AiStream, endedOk: boolean): Promise<void> {
    if (this.lineage === null) return;
    await this.place?.remember(stream.sessionId, endedOk).catch(() => {});
  }

  /** 고정 자리를 놓는다 (일이 어떻게 끝나든) */
  async close(): Promise<void> {
    await this.place?.release();
    this.place = null;
  }
}
