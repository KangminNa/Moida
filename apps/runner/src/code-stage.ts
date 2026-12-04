import { writeFile } from 'node:fs/promises';
import type { AgentUser } from './agent-user';
import { CodeEnv } from './code-env';
import { CodeReport } from './code-report';
import { CodeSpec, CodeSpecProblem } from './code-spec';
import { ForgePulls, PullRefused } from './forge-pulls';
import { GitRepo, PatchRejected, type Replayed, RepoRefused, RepoUnreachable } from './git-repo';
import type { Job } from './job';
import { McpClient, ServerUnreachable, ToolRefused } from './mcp-client';
import { type CodeCredential, MoidaServer } from './moida-server';
import { RunEvent, RunResult } from './progress';
import type { PromptPack } from './prompt-pack';
import type { Redactor, RunLog } from './redactor';
import { RunEnding } from './run-ending';
import type { RunnerConfig } from './runner-config';
import { SandboxRoom } from './sandbox-room';
import type { SandboxStage } from './sandbox-stage';
import { StageCheck } from './stage-check';

// 코드 작업의 앞뒤 (docs/코드작업.md 3단계). JobRun이 AI 앞뒤에서 부르고, 그동안에도 보고 고리를 돌려 임대를 늘리고 취소를 듣는다.
//   앞: 저장소 정보 → 자리 → 깨끗한 clone(러너) → 사본을 agent에게 → setup(agent)
//   뒤: checks(agent, check. 떨어지면 JobRun이 같은 자리에서 AI에게 한 번 더 맡기고 다시 돌린다)
//       → 바뀐 것을 patch로(agent) → agent 프로세스 모두 끄기 → 깨끗한 clone에 옮기기(러너)
//       → 맡긴 경로 밖이면 실패 → 커밋 하나 → moida/<작업>에 push(러너)
// 4단계 (code-github가 맡긴 일, repo.id가 있음): 앞에서 code_credential로 토큰을 받고, 뒤에서 push → draft PR(러너가 GitHub에)
// → code_pull_opened → 결과물 → 결재(code.pr.merge).
// 5단계 ("고쳐 달라"로 다시 온 일): 늘 최신 기준 브랜치를 받아 앞 PR의 변경을 3-way로 다시 얹는다. 충돌은 표시로 남겨 AI가 풀고,
// 브랜치는 늘 base 위의 커밋 하나라 같은 브랜치에 덮어쓴다 (그사이 브랜치가 바뀌었으면 덮지 않는다: force-with-lease).
// 결재는 JobRun이 결과물을 올린 뒤 requestApproval로 올린다: 결재 대기가 되면 임대가 끝나 올릴 수 없다.
// 토큰은 러너의 메모리와 러너 git의 환경에만 있다 (AI는 다른 사용자라 읽지 못한다).
// 러너는 AI의 자리에서 아무것도 실행하지 않는다. AI의 변경은 agent 권한으로 만든 patch라는 데이터 하나로만 받는다:
// AI가 .git에 심은 훅 · 설정이 토큰을 가진 러너의 git에서 돌지 않게.
export class CodeStage implements SandboxStage {
  private static readonly SETUP_MS = 15 * 60_000;
  private static readonly CHECK_MS = 10 * 60_000;
  private static readonly PATCH_MS = 2 * 60_000;
  /** 한 번에 올리는 변경의 한도 */
  private static readonly PATCH_MAX = 20 * 1024 * 1024;
  private static readonly PUSH_TRIES = 3;
  private static readonly SUMMARY_MAX = 4_000;
  static readonly MERGE_ACTION = 'code.pr.merge';
  static readonly PULL_TARGET = 'pull_request';
  /** 바꾼 파일이 없어도 done이다 (결과물은 덤) */
  readonly needsOutputs = false;

  private spec: CodeSpec | null = null;
  private room: SandboxRoom | null = null;
  private repo: GitRepo | null = null;
  /** 저장소에 닿지 못해 돌려줬는가 (러너가 쉬었다 다시 빌린다) */
  private unreached = false;
  /** code-github의 저장소 토큰과 API 주소 (repo.id가 있는 일만) */
  private credential: Omit<CodeCredential, 'pull'> | null = null;
  /** PR을 열고 남긴 뒤 올릴 결재 */
  private approval: { pullId: string; version: number; note: string } | null = null;
  /** 토큰까지 지우는 Redactor (결과 · 기록에 토큰이 남지 않게) */
  private redactor: Redactor | null = null;
  /** "고쳐 달라"로 다시 온 일: 다시 얹은 앞 PR의 끝과 충돌한 파일 */
  private previous: Replayed | null = null;
  /** 저장소의 선언에서 읽은 환경과 이 일의 명령 (P2) */
  private env: CodeEnv | null = null;

  constructor(
    private readonly job: Job,
    private readonly config: RunnerConfig,
    private readonly agent: AgentUser,
    private readonly log: RunLog,
    /** 기기 토큰으로 연 서버 (code_credential · code_pull_opened). 결재는 작업 토큰으로 따로 연다 */
    private readonly server: MoidaServer | null = null,
  ) {}

  /** PR을 열어 결재를 올릴 차례인가 (JobRun이 결과물을 올린 뒤 requestApproval을 부른다) */
  get awaitsApproval(): boolean {
    return this.approval !== null;
  }

  /** 저장소에 닿지 못해 일을 돌려줬는가 */
  get unreachable(): boolean {
    return this.unreached;
  }

  /** AI CLI의 자리를 만들 곳 (prepare 뒤) */
  get workspaceRoom(): SandboxRoom | null {
    return this.room;
  }

  /** AI에게 줄 일: 저장소 · 고칠 곳 · 검사 단락을 더한다 (이어서 고치는 일이면 다시 얹은 것과 충돌한 파일도) */
  aiJob(prompts: PromptPack): Job {
    if (!this.spec) return this.job;
    const brief = [
      this.spec.brief(prompts),
      ...(this.spec.mapsProject && this.env
        ? [this.env.mapBrief(prompts, this.job.project)]
        : []),
    ].join('\n\n');
    return this.job.withBrief(
      this.previous === null ? brief : `${brief}\n\n${this.replayBrief(prompts)}`,
    );
  }

  /** 다시 얹은 앞 PR을 AI에게 알리는 단락 (틀 code-replay) */
  private replayBrief(prompts: PromptPack): string {
    const { previous, spec, repo } = this;
    if (previous === null || spec === null || repo === null) return '';
    const shown = previous.conflicts.slice(0, CodeReport.FILES_SHOWN);
    return prompts.fill('code-replay', {
      branch: spec.branch,
      base: spec.base,
      sha: repo.baseSha.slice(0, 7),
      conflicts: shown.map((f) => `- ${f}`).join('\n'),
      more: previous.conflicts.length - shown.length,
    });
  }

  /** AI 전에. 끝낼 이유가 생기면 그 끝, 아니면 null */
  async prepare(
    signal: AbortSignal,
    note: (event: RunEvent) => void,
    redactor: Redactor,
  ): Promise<RunEnding | null> {
    const failed = (error: string) => RunEnding.submit(error, RunResult.failed(error, redactor));
    let spec: CodeSpec;
    try {
      spec = CodeSpec.from(this.job.taskId, this.job.codePayload);
    } catch (error) {
      if (error instanceof CodeSpecProblem)
        return failed(`코드 작업의 저장소 정보가 틀려요: ${error.message}`);
      throw error;
    }
    this.spec = spec;
    this.redactor = redactor;
    // code-github가 맡긴 일: 토큰과 이미 연 PR. 받지 못하면 AI를 띄우지 않는다
    let continued = false;
    if (spec.repoId !== null) {
      const got = await this.credentialOf(signal);
      if (got instanceof RunEnding) return got;
      if (got === null) return null;
      this.credential = got;
      this.redactor = redactor.with(got.token);
      continued = got.pull !== null && got.pull.branch === spec.branch;
    }
    const auth = this.credential?.token ?? null;
    const room = await SandboxRoom.open(this.config.workDir, this.job.taskId, this.agent);
    this.room = room;
    note(new RunEvent(RunEvent.READ, `저장소를 받아요: ${spec.repoUrl} (${spec.base})`, 0));
    try {
      this.repo = await GitRepo.clone(spec, room.cleanDir, room.gitHome, auth, signal);
      if (continued)
        this.previous = await this.repo.replay(spec.branch, room.patchFile, auth, signal);
    } catch (error) {
      if (signal.aborted) return null;
      if (error instanceof RepoUnreachable) {
        this.unreached = true;
        return RunEnding.release(`저장소에 닿지 못해 돌려줘요: ${error.message}`);
      }
      if (error instanceof RepoRefused)
        return failed(`저장소를 받지 못했어요: ${this.clean(error.message)}`);
      if (error instanceof PatchRejected) return failed(error.message);
      throw error;
    }
    const repo = this.repo;
    // 선언 파일에서 환경을 읽고 (러너의 깨끗한 clone에서, 실행 없이) 이 일의 명령을 정한다
    const env = await CodeEnv.read(room.cleanDir, spec, this.job.project, this.config.egressAllowFile);
    this.env = env;
    spec = spec.withCommands(env.setup, env.checks);
    this.spec = spec;
    for (const line of env.lines()) note(new RunEvent(RunEvent.READ, line, 0));
    await env.report(this.job, this.config, spec.mapsProject, this.log);
    note(
      new RunEvent(
        RunEvent.RESULT,
        `저장소를 받았어요 (${spec.base} ${repo.baseSha.slice(0, 7)})`,
        0,
      ),
    );
    if (this.previous !== null)
      note(
        new RunEvent(
          RunEvent.READ,
          `앞 PR의 변경을 다시 얹었어요 (충돌 ${this.previous.conflicts.length}개)`,
          0,
        ),
      );
    await room.handOver();
    // 다시 얹은 작업 트리는 AI의 사본으로 넘어갔다. 깨끗한 clone은 base로 되돌려 patch를 견줄 자리로 둔다
    if (this.previous !== null) await repo.restore();
    if (spec.setup === null) return null;
    note(new RunEvent(RunEvent.READ, `setup: ${spec.setup}`, 0));
    const out = await this.agent.run(spec.setup, {
      cwd: room.workDir,
      env: room.env(),
      timeoutMs: CodeStage.SETUP_MS,
      signal,
    });
    if (out.aborted) return null;
    if (!out.ok) {
      note(new RunEvent(RunEvent.ERROR, `setup ${out.how}`, 0));
      return failed(`setup이 ${out.how}로 끝나 AI를 띄우지 않았어요\n${CodeReport.tail(out.tail)}`);
    }
    note(new RunEvent(RunEvent.RESULT, 'setup 통과', 0));
    return null;
  }

  /** AI가 잘 끝난 뒤의 검사 명령들 (agent로, AI의 작업 폴더에서). 그만두게 하면 돌린 데까지 */
  async check(signal: AbortSignal, note: (event: RunEvent) => void): Promise<StageCheck[]> {
    const { spec, room, redactor } = this;
    if (!spec || !room || !redactor) throw new Error('준비하지 않은 코드 작업이에요');
    const checks: StageCheck[] = [];
    for (const command of spec.checks) {
      if (signal.aborted) break;
      note(new RunEvent(RunEvent.READ, `검사: ${command}`, 0));
      const out = await this.agent.run(command, {
        cwd: room.workDir,
        env: room.env(),
        timeoutMs: CodeStage.CHECK_MS,
        signal,
      });
      if (out.aborted) break;
      note(
        new RunEvent(out.ok ? RunEvent.RESULT : RunEvent.ERROR, `검사 ${command}: ${out.how}`, 0),
      );
      checks.push(StageCheck.ofStep(command, out, redactor));
    }
    return checks;
  }

  /** AI가 잘 끝난 뒤. AI의 마지막 답(요약)과 마지막 검사로 결과를 만든다 */
  async finish(
    summary: string,
    checks: readonly StageCheck[],
    signal: AbortSignal,
    note: (event: RunEvent) => void,
    redactor: Redactor,
  ): Promise<RunEnding> {
    const { spec, room, repo } = this;
    if (!spec || !room || !repo) throw new Error('준비하지 않은 코드 작업이에요');
    const failed = (error: string) => RunEnding.submit(error, RunResult.failed(error, redactor));

    // 바뀐 것: agent 권한으로 사본에서 기준 커밋과의 차이를 patch 하나로 (러너는 AI의 .git에서 git을 돌리지 않는다)
    const patch = await this.patchOf(room, repo.baseSha, signal);
    if (signal.aborted) return RunEnding.quiet('바뀐 것을 모으다 그만뒀어요');
    if (typeof patch === 'string') return failed(patch);
    // 토큰을 쓰기 전에: AI가 띄워 둔 프로세스가 하나도 남지 않게
    await this.agent.killAll();
    await writeFile(room.patchFile, patch, { mode: 0o600 });
    let files: readonly string[];
    try {
      files = await repo.apply(room.patchFile, patch.length === 0);
    } catch (error) {
      if (error instanceof PatchRejected)
        return failed(`바뀐 것을 깨끗한 저장소에 옮기지 못해 올리지 않았어요: ${error.message}`);
      throw error;
    }
    const brief = summary.trim().slice(0, CodeStage.SUMMARY_MAX);
    if (files.length === 0)
      return RunEnding.submit(
        '바꾼 파일이 없어요',
        RunResult.done(['바꾼 파일이 없어 올리지 않았어요.', '', brief].join('\n'), redactor),
      );
    const outside = spec.outside(files);
    if (outside.length > 0)
      return failed(
        `맡긴 경로 밖을 고쳐서 올리지 않았어요: ${CodeReport.list(outside).join(', ')}`,
      );
    const marked = await repo.conflictMarkers();
    if (marked.length > 0)
      return failed(`충돌 표시가 남아 올리지 않았어요: ${CodeReport.list(marked).join(', ')}`);

    const head = await repo.commit(
      [`moida: ${this.job.title}`.slice(0, 72), '', brief || '(요약 없음)'].join('\n'),
      `${this.job.agentName || '에이전트'} (Moida)`,
    );
    const pushed = await this.push(repo, spec.branch, signal);
    if (pushed !== null) return failed(this.clean(pushed));
    note(new RunEvent(RunEvent.WRITE, `${spec.branch}에 올렸어요 (${head.slice(0, 7)})`, 0));
    this.log.info(
      `${this.job.taskId}: ${spec.branch}에 올렸어요 (${head.slice(0, 7)}, 파일 ${files.length}개)`,
    );
    const report = new CodeReport(
      spec,
      repo.baseSha,
      head,
      files,
      checks,
      brief,
      this.env?.lines() ?? [],
    );
    if (this.credential === null)
      return RunEnding.submit('올렸어요', RunResult.done(report.text(), redactor));
    // code-github: draft PR을 열고(있으면 본문만 고침) 남긴다. 결재는 결과물 뒤에 JobRun이 올린다
    const opened = await this.openPull(spec, head, report, signal);
    if (typeof opened === 'string') return failed(this.clean(opened));
    note(new RunEvent(RunEvent.WRITE, `PR을 열었어요: ${opened.url}`, 0));
    return RunEnding.submit(
      'PR을 열었어요',
      RunResult.done(`${opened.url}\n\n${report.text()}`, redactor),
    );
  }

  /**
   * PR의 머지 결재를 올린다 (작업 토큰으로: 에이전트의 이름이고 approval_actions에 code.pr.merge가 있어야 한다).
   * 올리면 null (작업은 결재 대기가 된다), 못 올리면 실패로 끝낼 그 끝
   */
  async requestApproval(signal: AbortSignal, redactor: Redactor): Promise<RunEnding | null> {
    const { approval } = this;
    if (approval === null || signal.aborted) return null;
    const failed = (error: string) => RunEnding.submit(error, RunResult.failed(error, redactor));
    if (!this.job.runToken) return failed('작업 토큰이 없어 결재를 올리지 못했어요');
    const asAgent = new MoidaServer(new McpClient(this.config.mcpUrl, this.job.runToken));
    try {
      await asAgent.requestApproval({
        requestId: `code-merge:${this.job.taskId}:${approval.version}`,
        action: CodeStage.MERGE_ACTION,
        targetKind: CodeStage.PULL_TARGET,
        targetId: approval.pullId,
        targetVersion: approval.version,
        note: approval.note,
      });
      return null;
    } catch (error) {
      if (error instanceof ToolRefused)
        return failed(
          `PR을 열었지만 결재를 올리지 못했어요: ${error.message} (에이전트의 결재 동작에 ${CodeStage.MERGE_ACTION}가 있어야 해요)`,
        );
      return failed(`PR을 열었지만 결재를 올리지 못했어요: ${(error as Error).message}`);
    }
  }

  /** code_credential. 받지 못하면 그 끝(실패 · 돌려줌), 그만뒀으면 null */
  private async credentialOf(signal: AbortSignal): Promise<CodeCredential | RunEnding | null> {
    const failed = (error: string) =>
      RunEnding.submit(error, RunResult.failed(error, this.redactor as Redactor));
    if (this.server === null) return failed('저장소 토큰을 받을 서버 연결이 없어요');
    try {
      return await this.server.codeCredential(this.job.taskId, signal);
    } catch (error) {
      if (signal.aborted) return null;
      if (error instanceof ToolRefused)
        return failed(`저장소 토큰을 받지 못했어요: ${error.message}`);
      if (error instanceof ServerUnreachable)
        return RunEnding.release(`저장소 토큰을 받지 못해 돌려줘요: ${error.message}`);
      throw error;
    }
  }

  /** draft PR을 열고 code_pull_opened로 남긴다. 결재에 쓸 판을 기억한다. 못 하면 이유 글 */
  private async openPull(
    spec: CodeSpec,
    head: string,
    report: CodeReport,
    signal: AbortSignal,
  ): Promise<{ number: number; url: string } | string> {
    const credential = this.credential;
    if (credential === null || this.server === null) return 'PR을 열 자격이 없어요';
    let pull: { number: number; url: string };
    try {
      const forge = ForgePulls.of(credential.apiUrl, credential.token, spec.repoUrl);
      pull = await forge.ensure(
        spec.branch,
        spec.base,
        `moida: ${this.job.title}`.slice(0, 120),
        `${report.text()}\n\n---\nMoida 작업 ${this.job.taskId}가 연 PR이에요. 머지는 Moida 결재 뒤에 해요.`,
        signal,
      );
    } catch (error) {
      if (error instanceof PullRefused)
        return `${spec.branch}에 올렸지만 PR을 열지 못했어요: ${error.message}`;
      return `${spec.branch}에 올렸지만 저장소 서비스에 닿지 못해 PR을 열지 못했어요: ${(error as Error).message}`;
    }
    try {
      const saved = await this.server.codePullOpened(this.job.taskId, {
        number: pull.number,
        url: pull.url,
        branch: spec.branch,
        headSha: head,
        checks: report.checks.map((c) => ({ command: c.name, ok: c.ok })),
      });
      const note = report.approvalNote(pull.url);
      this.approval = { pullId: saved.pullId, version: saved.version, note };
      return pull;
    } catch (error) {
      return `PR을 열었지만 Moida에 남기지 못했어요 (${pull.url}): ${(error as Error).message}`;
    }
  }

  /** 토큰을 지운 글 */
  private clean(text: string): string {
    return this.redactor ? this.redactor.clean(text) : text;
  }

  /** 자리를 지운다 (agent 프로세스를 모두 끈 뒤). 실패해도 일의 끝은 바꾸지 않는다 */
  async close(): Promise<void> {
    try {
      await this.room?.close();
    } catch (error) {
      this.log.info(`${this.job.taskId}: 작업 자리를 지우지 못했어요: ${(error as Error).message}`);
    }
  }

  /** agent 권한으로 만든 patch. 실패면 그 이유 글 */
  private async patchOf(
    room: SandboxRoom,
    base: string,
    signal: AbortSignal,
  ): Promise<Buffer | string> {
    const options = { cwd: room.workDir, env: room.env(), timeoutMs: CodeStage.PATCH_MS, signal };
    const added = await this.agent.exec('git', ['add', '-A'], options);
    if (!added.ok) return `바뀐 것을 모으지 못했어요 (git add ${added.how}): ${added.tail}`;
    const diff = await this.agent.exec(
      'git',
      [
        '-c',
        'core.quotePath=false',
        'diff',
        '--cached',
        '--binary',
        '--no-color',
        '--no-ext-diff',
        '--no-renames',
        base,
      ],
      { ...options, stdoutMax: CodeStage.PATCH_MAX },
    );
    if (diff.ok && diff.stdout === null)
      return `바뀐 것이 너무 커서 올리지 않았어요 (${CodeStage.PATCH_MAX / 1024 / 1024}MB 넘음)`;
    if (!diff.ok || diff.stdout === null)
      return `바뀐 것을 모으지 못했어요 (git diff ${diff.how}): ${diff.tail}`;
    return diff.stdout;
  }

  /** 잠깐 닿지 못하면 몇 번 더. 끝내 안 되면 그 이유 (AI의 일을 처음부터 다시 하지 않게 실패로 끝낸다) */
  private async push(repo: GitRepo, branch: string, signal: AbortSignal): Promise<string | null> {
    for (let attempt = 1; ; attempt++) {
      try {
        await repo.push(
          branch,
          this.credential?.token ?? null,
          signal,
          this.previous?.head ?? null,
        );
        return null;
      } catch (error) {
        const retry =
          error instanceof RepoUnreachable && attempt < CodeStage.PUSH_TRIES && !signal.aborted;
        if (!retry) return `${branch}에 올리지 못했어요: ${(error as Error).message}`;
        await new Promise((done) => setTimeout(done, 2_000 * attempt));
      }
    }
  }
}
