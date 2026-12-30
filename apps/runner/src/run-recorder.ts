import type { AiStream } from './ai-tool';
import { pause } from './backoff';
import type { CliSessions } from './cli-sessions';
import type { Job } from './job';
import type { JobLineage } from './job-lineage';
import type { LineagePlace, LineageStore } from './lineage-store';
import type { MoidaServer } from './moida-server';
import type { RunLog } from './redactor';
import { SessionUpload } from './session-upload';

// 세션 키마다 CLI 세션 재개 (기획서 결정 2026-11-17). JobRun의 앞뒤에서 부른다.
//   시작(begin)  세션 키의 고정 자리를 잡고(세션을 남기는 엔진 · 일만), 앞 실행의 CLI 세션을 재개할지 정한다
//   끝(remember) CLI가 끝난 뒤 고정 자리에 이번 CLI 세션을 남긴다. 남기지 못해도 일은 실패시키지 않는다
//   놓기(close)   고정 자리를 놓기 전에 이번 세션 파일을 서버에 넣는다 (S1c, SessionUpload). 고정 자리가 있는 일만
// 세션 키가 없는 일(next_jobs에 run이 없는 일, 작업 토큰이 없는 일)은 아무것도 하지 않는다.
export class RunRecorder {
  /** 앞 실행은 취소를 다음 보고(3초)에서 알고, 끄는 데 3초까지 걸린다 */
  private static readonly HANDOVER_MS = 8_000;
  private static readonly HANDOVER_STEP_MS = 250;
  private place: LineagePlace | null = null;
  private lineage: JobLineage | null = null;
  /** remember가 받은 이번 CLI 세션 */
  private cliSession: string | null = null;
  private taskId: string | null = null;

  constructor(
    private readonly store: LineageStore,
    /** 엔진이 세션 파일을 두는 법. null이면 남기지도 재개하지도 않는다 (EngineAdapter.sessions) */
    private readonly sessions: CliSessions | null,
    private readonly log: RunLog,
    /** 세션 파일을 넣을 서버 (S1c). 없으면 넣지 않는다 (시험) */
    private readonly server: MoidaServer | null = null,
  ) {}

  /** 세션 키가 있는 일이면 이번 실행(재개할 세션)을 실은 일. 아니면 그대로 */
  async begin(job: Job): Promise<Job> {
    const lineage = job.lineage;
    if (lineage === null || job.runToken === null) return job;
    this.taskId = job.taskId;
    const { sessions } = this;
    const cutOk = job.chat?.redirected ?? false;
    if (lineage.keep && sessions)
      this.place = await this.claim(lineage.key, sessions, cutOk).catch((error) => {
        this.log.info(`${job.taskId}: 세션 키의 자리를 잡지 못해 새로 시작해요: ${error.message}`);
        return null;
      });
    const resumeFrom = (await this.place?.resumable(lineage.candidate, cutOk)) ?? null;
    this.lineage = lineage.started(resumeFrom);
    return job.withLineage(this.lineage);
  }

  /** 멈추고 바꾼 회차면 앞 실행이 꺼지며 자리를 놓을 때까지 잠깐 기다린다 */
  private async claim(
    key: string,
    sessions: CliSessions,
    redirected: boolean,
  ): Promise<LineagePlace | null> {
    const until = Date.now() + (redirected ? RunRecorder.HANDOVER_MS : 0);
    for (;;) {
      const place = await this.store.claim(key, sessions);
      if (place !== null || Date.now() >= until) return place;
      await pause(RunRecorder.HANDOVER_STEP_MS);
    }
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
   * (다음 실행이 재개해도 되는 세션). cut: 관리자가 멈춰서 하던 중에 끊긴 것 (멈추고 바꾼 회차만 재개한다)
   */
  async remember(stream: AiStream, endedOk: boolean, cut = false): Promise<void> {
    if (this.lineage === null) return;
    this.cliSession = stream.sessionId;
    await this.place?.remember(stream.sessionId, endedOk, cut).catch(() => {});
  }

  /** 고정 자리를 놓는다 (일이 어떻게 끝나든). 그 전에 남은 이번 CLI 세션 파일을 서버에 넣는다 (넣지 못해도 일과 상관없다) */
  async close(): Promise<void> {
    if (this.place && this.server && this.cliSession && this.taskId)
      await new SessionUpload(this.server, this.log)
        .push(this.place, this.cliSession, this.taskId)
        .catch(() => {});
    await this.place?.release();
    this.place = null;
  }
}
