import type { AgentUser } from './agent-user';
import { DesignCheck } from './design-check';
import { HookSteps } from './hook-steps';
import type { Job } from './job';
import { JobHooks } from './job-hooks';
import { MakeMaterials } from './make-materials';
import {
  MaterialBroken,
  MaterialDownloader,
  type MaterialFile,
  MaterialGone,
} from './material-downloader';
import { ServerUnreachable } from './mcp-client';
import type { MoidaServer } from './moida-server';
import { OutputBatch } from './output-batch';
import { RunEvent, RunResult } from './progress';
import type { PromptPack } from './prompt-pack';
import type { Redactor, RunLog } from './redactor';
import { ResultShots } from './result-shots';
import { RunEnding } from './run-ending';
import type { RunnerConfig } from './runner-config';
import { SandboxRoom } from './sandbox-room';
import type { SandboxStage } from './sandbox-stage';
import { ShotBundle } from './shot-bundle';
import { StageCheck } from './stage-check';
import { VideoCheck } from './video-check';

// 만들기 작업의 앞뒤 (결과물 2차). 칸 안에서 AI가 셸로 PPT · 문서 · 영상을 만들어 outputs/에 두면 JobRun이 결과물로 올린다.
//   앞: 자리 → 재료 결과물을 표로 받아 inputs/에(러너) → 빈 작업 폴더 · 재료를 agent에게
//   검사: outputs 폴더에 올릴 파일이 있는가, 디자인 기준 · 결과 화면. 떨어지면 JobRun이 AI에게 한 번 더 맡긴다
//   (페이지 · 앱 코드를 고치는 일(page_base · app_code_base)은 2026-12-05 S9에 앱 · 페이지와 함께 없앴다)
//   뒤: agent 프로세스를 모두 끄고(띄워 둔 변환기 · 서버) 요약을 결과로. 올린 결과물이 없으면 JobRun이 실패로 끝낸다
//       (검사를 지나도 서버가 받지 않으면 없을 수 있다)
// 결재는 없다: Moida 안에 보관하는 것은 발행이 아니다.
export class MakeStage implements SandboxStage {
  private static readonly SUMMARY_MAX = 4_000;
  /** 훅 명령 하나의 시간 한도 (P5) */
  private static readonly HOOK_MS = 10 * 60_000;
  readonly awaitsApproval = false;
  readonly needsOutputs = true;

  private readonly materials: MakeMaterials;
  private room: SandboxRoom | null = null;
  /** 받은 재료 파일 */
  private files: readonly MaterialFile[] = [];
  /** 그사이 휴지통에 가 받지 못한 재료 */
  private gone: readonly string[] = [];
  private unreached = false;
  /** 훅 명령의 출력을 지울 것 (prepare에서 받는다) */
  private redactor: Redactor | null = null;

  constructor(
    private readonly job: Job,
    private readonly config: RunnerConfig,
    private readonly agent: AgentUser,
    private readonly log: RunLog,
    /** 기기 토큰으로 연 서버 (begin_download) */
    private readonly server: MoidaServer,
  ) {
    this.materials = MakeMaterials.from(job.makePayload);
  }

  get unreachable(): boolean {
    return this.unreached;
  }

  get workspaceRoom(): SandboxRoom | null {
    return this.room;
  }

  aiJob(prompts: PromptPack): Job {
    const brief = this.brief(prompts);
    return brief === null ? this.job : this.job.withBrief(brief);
  }

  /** AI에게 재료를 알리는 단락 (틀 make). 알릴 것이 없으면 null */
  private brief(prompts: PromptPack): string | null {
    const { files, gone, room } = this;
    const materials = files.length > 0 || gone.length > 0;
    if (!materials) return null;
    const shown = room === null ? [] : files;
    return prompts.fill('make', {
      materials,
      inputs: room?.inputsDir ?? null,
      files: shown.map((f) => `- ${f.name} (${MakeStage.sizeOf(f.size)})`).join('\n'),
      gone: gone.length,
    });
  }

  async prepare(
    signal: AbortSignal,
    note: (event: RunEvent) => void,
    redactor: Redactor,
  ): Promise<RunEnding | null> {
    const failed = (error: string) => RunEnding.submit(error, RunResult.failed(error, redactor));
    const room = await SandboxRoom.open(this.config.workDir, this.job.taskId, this.agent);
    this.room = room;
    // 재료(payload.make)와 대화 · 위임으로 넣은 참조 결과물(payload.refs)을 함께 받는다 (2026-11-15 B)
    const outputs = [...new Set([...this.materials.outputs, ...this.job.refs.outputs])];
    const inputs = outputs.length > 0 ? await room.openInputs() : null;
    if (outputs.length > 0 && inputs !== null) {
      const dir = inputs;
      const downloader = new MaterialDownloader(this.server, this.config.serverUrl);
      const files: MaterialFile[] = [];
      const gone: string[] = [];
      note(new RunEvent(RunEvent.READ, `재료 파일 ${outputs.length}개를 받아요`, 0));
      for (const id of outputs) {
        try {
          files.push(await downloader.download(this.job.taskId, id, dir, signal));
        } catch (error) {
          if (signal.aborted) return null;
          if (error instanceof MaterialGone) {
            gone.push(id);
            note(new RunEvent(RunEvent.ERROR, `재료에서 뺐어요 (${id}): ${error.message}`, 0));
            continue;
          }
          if (error instanceof MaterialBroken)
            return failed(`재료를 받지 못했어요: ${error.message}`);
          if (error instanceof ServerUnreachable) {
            this.unreached = true;
            return RunEnding.release(`재료를 받지 못해 돌려줘요: ${error.message}`);
          }
          throw error;
        }
      }
      this.files = files;
      this.gone = gone;
      note(new RunEvent(RunEvent.RESULT, `재료 파일 ${files.length}개를 받았어요`, 0));
    }
    await room.handOver(this.job, false);
    // 훅 on_start.run (P5, docs/운영.md D28): 떨어지면 AI를 띄우지 않는다
    this.redactor = redactor;
    const bad = (await this.hooks(true, signal, note)).find((c) => !c.ok);
    return bad ? failed(`${bad.name}이 ${bad.how}로 끝나 AI를 띄우지 않았어요`) : null;
  }

  /** 훅 명령들을 작업 폴더에서 agent로: start면 on_start.run(떨어지면 멈춤), 아니면 after_change → before_finish */
  private async hooks(start: boolean, signal: AbortSignal, note: (e: RunEvent) => void) {
    const all = new HookSteps(JobHooks.of(this.job));
    const steps = start ? all.start(null) : all.finish([]);
    if (this.room === null || this.redactor === null || steps.length === 0) return [];
    const opts = { timeoutMs: MakeStage.HOOK_MS, signal, note, stopOnFail: start };
    return (await HookSteps.run(this.agent, this.room, steps, { ...opts, redactor: this.redactor }))
      .checks;
  }

  /**
   * 만든 파일이 outputs 폴더 바로 아래에 있는가 (OutputBatch가 올리는 이름의 보통 파일).
   * 목록만 읽고, 결과 화면 묶음(ShotBundle)이 낸 파일을 agent 권한으로 읽는다
   */
  async check(signal: AbortSignal, note: (event: RunEvent) => void): Promise<StageCheck[]> {
    if (this.room === null) return [];
    const dir = this.room.outputsDir;
    // 목록 · 크기는 agent 권한으로 읽는다 (칸의 러너는 agent의 700 폴더를 직접 읽지 못한다)
    const listed = await this.agent.list(dir);
    const files = (listed ?? []).filter((e) => e.file && OutputBatch.nameProblem(e.name) === null);
    const names = files.map((e) => e.name);
    const made = names.length > 0;
    const none =
      listed === null
        ? `${dir}를 읽지 못했어요 (러너의 문제예요. 파일을 다시 만들 필요는 없어요)`
        : `${dir} 바로 아래에 둔 파일이 없어요 (폴더 · 링크 · 숨김 파일은 올라가지 않아요)`;
    const checks = [
      StageCheck.seen('결과물 파일', made, made ? `${names.length}개` : '없음', none),
    ];
    // 훅 after_change · before_finish (P5): 떨어지면 검사처럼 AI에게 되돌린다
    checks.push(...(await this.hooks(false, signal, note)));
    if (!made) return checks;
    // 결과 화면 찍기 · 참고 화면과 비교 (2026-11-28): 낸 파일의 묶음을 찍는다
    const bundle = await ShotBundle.gather(this.agent, dir, files);
    // 디자인 기준 · 토큰 밖 색 · 크기 (P4): 앱만이 아니라 모든 만들기 일의 낸 HTML · CSS를 묶음 전체와 함께 본다
    const design = DesignCheck.check(bundle.entries(new Set(bundle.made)), bundle.entries());
    if (design) checks.push(design);
    checks.push(...(await new ResultShots(this.agent, this.room).checks(bundle, signal, note)));
    // 영상(mp4 · webm)은 ffprobe로 열리는지 · 브라우저가 트는 모양인지 (영상 작업, 2026-12-09)
    checks.push(...(await new VideoCheck(this.agent, this.room).checks(names, signal)));
    // 앱의 동작 테스트는 앱 저장소 CI의 Playwright Test와 테스트 에이전트가 한다 (Moida 2 S2, docs/운영.md 9장): 러너 앱 QA는 없앴다
    return checks;
  }

  async finish(
    summary: string,
    _checks: readonly StageCheck[],
    _signal: AbortSignal,
    _note: (event: RunEvent) => void,
    redactor: Redactor,
  ): Promise<RunEnding> {
    // 결과물을 모으기 전에: AI가 띄워 둔 변환기 · 서버가 파일을 쥐고 있지 않게
    await this.agent.killAll();
    const brief = summary.trim().slice(0, MakeStage.SUMMARY_MAX) || '(요약 없음)';
    return RunEnding.submit('만들었어요', RunResult.done(brief, redactor));
  }

  async requestApproval(): Promise<RunEnding | null> {
    return null;
  }

  async close(): Promise<void> {
    try {
      await this.room?.close();
    } catch (error) {
      this.log.info(`${this.job.taskId}: 작업 자리를 지우지 못했어요: ${(error as Error).message}`);
    }
  }

  private static sizeOf(bytes: number): string {
    if (bytes < 1024) return `${bytes}B`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)}KB`;
    return `${(bytes / 1024 / 1024).toFixed(1)}MB`;
  }
}
