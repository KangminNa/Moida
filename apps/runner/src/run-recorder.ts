import type { AiStream } from './ai-tool';
import { pause } from './backoff';
import type { CliSessions } from './cli-sessions';
import type { Job } from './job';
import type { JobLineage } from './job-lineage';
import { type LineagePlace, LineageStore } from './lineage-store';
import type { MoidaServer } from './moida-server';
import type { RunLog } from './redactor';
import type { RunEnding } from './run-ending';
import type { RunnerConfig } from './runner-config';
import { SessionUpload } from './session-upload';

/** 터미널 세션의 번호로 그 파일들 (본 세션이 먼저). 없거나 사람이 모으지 않게 한 폴더의 것이면 빈 목록 */
export type ForkFiles = (session: string, tool: CliSessions['tool']) => Promise<readonly string[]>;

// 세션 키마다 CLI 세션 재개 (기획서 결정 2026-11-17). JobRun의 앞뒤에서 부른다.
//   시작(begin)  세션 키의 고정 자리를 잡고(세션을 남기는 엔진 · 일만), 앞 실행의 CLI 세션을 재개할지 정한다
//                 사람이 터미널에서 연 세션을 이어받은 대화의 첫 실행이면 그 세션을 갈라 연다 (fork, 허브.md 5p-7)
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
    /** 터미널 세션의 파일을 앱에 묻는 길 (Moida 앱 안의 러너만) */
    private readonly forkFiles: ForkFiles | null = null,
  ) {}

  static of(
    config: Pick<RunnerConfig, 'lineagesDir' | 'forkFiles'>,
    sessions: CliSessions | null,
    log: RunLog,
    server: MoidaServer,
  ): RunRecorder {
    return new RunRecorder(
      new LineageStore(config.lineagesDir),
      sessions,
      log,
      server,
      config.forkFiles,
    );
  }

  /** 세션 키가 있는 일이면 이번 실행(재개할 세션)을 실은 일. 아니면 그대로 */
  async begin(job: Job): Promise<Job> {
    const lineage = job.lineage;
    if (lineage === null || job.runToken === null) return job;
    this.taskId = job.taskId;
    const { sessions } = this;
    const cutOk = job.chat?.redirected ?? false;
    const waits = cutOk || (job.chat?.entered ?? false);
    if (lineage.keep && sessions)
      this.place = await this.claim(lineage.key, sessions, waits).catch((error) => {
        this.log.info(`${job.taskId}: 세션 키의 자리를 잡지 못해 새로 시작해요: ${error.message}`);
        return null;
      });
    const resumeFrom = (await this.place?.resumable(lineage.candidate, cutOk)) ?? null;
    const forkPath = resumeFrom === null ? await this.terminal(job, lineage.source) : null;
    this.lineage = lineage.started(resumeFrom, forkPath);
    return job.withLineage(this.lineage);
  }

  /** 갈라 열 파일. 세션을 남기는 자리 · 작업 폴더의 일만 (자리가 없으면 다음 회차가 이을 수 없다) */
  private async terminal(job: Job, source: string | null): Promise<string | null> {
    const { place } = this;
    if (source === null || place === null || job.workDir === null) return null;
    try {
      const files = (await this.forkFiles?.(source, place.sessions.tool)) ?? [];
      await place.bring(files);
      return files[0] ?? null;
    } catch (error) {
      this.log.info(`${job.taskId}: 터미널의 세션을 열지 못해 글로 이어받아요: ${String(error)}`);
      return null;
    }
  }

  /**
   * 갈라 열지 못하고 끝났으면 앞 이야기를 읽고 새로 시작할 같은 일. CLI는 열 수 없는 세션이면 시작을 알리지 않고 끝난다.
   * 아니면 null
   */
  unforked(job: Job, stream: AiStream, ending: RunEnding): Job | null {
    if (!this.lineage?.forkPath || stream.sessionId !== null || ending.result === null) return null;
    this.lineage = this.lineage.started(null);
    return job.withLineage(this.lineage);
  }

  /** 멈추고 바꾼 회차나 폴더로 옮긴 회차면 앞 실행이 꺼지며 자리를 놓을 때까지 잠깐 기다린다 */
  private async claim(
    key: string,
    sessions: CliSessions,
    waits: boolean,
  ): Promise<LineagePlace | null> {
    const until = Date.now() + (waits ? RunRecorder.HANDOVER_MS : 0);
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
