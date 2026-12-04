import { readFile } from 'node:fs/promises';
import type { CodeSpec } from './code-spec';
import type { Job } from './job';
import type { JobProject } from './job-project';
import { McpClient } from './mcp-client';
import type { PromptPack } from './prompt-pack';
import type { RunLog } from './redactor';
import { RepoHooks } from './repo-hooks';
import { RepoStack, type StackCommands } from './repo-stack';
import type { RunnerConfig } from './runner-config';
import { StackManifest } from './stack-manifest';

/** 칸의 나가는 허용 목록 (egress/allow.txt와 같은 글: 한 줄에 호스트 하나, 앞의 점은 하위 도메인 전부, # 뒤는 주석) */
export class EgressAllow {
  private constructor(private readonly entries: readonly string[]) {}

  static of(text: string): EgressAllow {
    return new EgressAllow(
      text
        .split('\n')
        .map((row) => row.replace(/#.*/, '').trim().toLowerCase())
        .filter(Boolean),
    );
  }

  /** 파일이 없거나 못 읽으면 null (허용 여부를 모른다) */
  static async read(file: string | null): Promise<EgressAllow | null> {
    if (file === null) return null;
    try {
      return EgressAllow.of(await readFile(file, 'utf8'));
    } catch {
      return null;
    }
  }

  allows(host: string): boolean {
    const name = host.toLowerCase();
    return this.entries.some((e) => (e.startsWith('.') ? name.endsWith(e) : name === e));
  }
}

// 코드 작업의 환경 (docs/운영.md 13.2 · D22 · D24, P2): 저장소의 선언에서 읽은 스택 · 명령 · 필요한 호스트와, 이 일에 쓸 명령.
// 검사는 스택의 검증 묶음 (P5: typecheck → lint → test → build 가운데 있는 것)이고, 저장소의 훅 파일(.moida/hooks.json)도 함께 읽는다.
// 명령의 우선순위: 저장소 설정(code-github의 setup · checks, 손으로 적은 것) → 프로젝트의 commands → 선언에서 읽은 값.
// 허용 목록에 없는 호스트는 열지 않는다 (허용 목록은 배포 파일이다): 결과와 프로젝트 화면에 알리고,
// 선언에서 읽은 setup은 필요한 호스트가 막혀 있으면 돌리지 않는다 (손으로 적은 setup은 그대로 돌린다)
export class CodeEnv {
  private static readonly TOOL = 'project_map_save';
  private static readonly HOOKS_TOOL = 'repo_hooks_save';
  /** 검증 묶음 (P5): 이 차례로, 정한 명령이 있는 것만 */
  private static readonly CHECKS: readonly string[] = ['typecheck', 'lint', 'test', 'build'];

  private constructor(
    readonly detected: RepoStack,
    readonly setup: string | null,
    readonly checks: readonly string[],
    /** 허용 목록에 없는 필요한 호스트. 허용 목록을 모르면 null */
    readonly blocked: readonly string[] | null,
    /** 막힌 호스트 때문에 돌리지 않은 setup */
    readonly skipped: string | null,
    /** 저장소의 훅 파일 (P5). 없으면 RepoHooks.NONE */
    readonly repoHooks: RepoHooks,
  ) {}

  /** 규칙만: 저장소 설정 · 프로젝트 · 읽은 값으로 이 일의 명령을 정한다 */
  static plan(
    repo: { setup: string | null; checks: readonly string[] },
    project: JobProject | null,
    detected: RepoStack,
    allow: EgressAllow | null,
    repoHooks: RepoHooks = RepoHooks.NONE,
  ): CodeEnv {
    const blocked = allow === null ? null : detected.hosts.filter((h) => !allow.allows(h));
    const own = repo.setup ?? project?.command('setup') ?? null;
    const found = detected.commands.setup ?? null;
    const held = own === null && found !== null && (blocked?.length ?? 0) > 0;
    const named = (commands: (name: string) => string | null | undefined) =>
      CodeEnv.CHECKS.flatMap((name) => {
        const line = commands(name);
        return line ? [line] : [];
      });
    const fromProject = named((n) => project?.command(n));
    const checks =
      repo.checks.length > 0
        ? repo.checks
        : fromProject.length > 0
          ? fromProject
          : named((n) => detected.commands[n as keyof StackCommands]);
    return new CodeEnv(
      detected,
      own ?? (held ? null : found),
      checks,
      blocked,
      held ? found : null,
      repoHooks,
    );
  }

  /** 깨끗한 clone의 선언 파일을 읽어 정한다 (실행 · 네트워크 없음) */
  static async read(
    dir: string,
    spec: CodeSpec,
    project: JobProject | null,
    allowFile: string | null,
  ): Promise<CodeEnv> {
    const files = await StackManifest.read(dir);
    const allow = await EgressAllow.read(allowFile);
    return CodeEnv.plan(
      spec,
      project,
      RepoStack.of(files),
      allow,
      RepoHooks.of(files.get(RepoHooks.FILE)),
    );
  }

  /** 결과 · 진행에 적는 줄 (알릴 것이 없으면 빈 목록) */
  lines(): readonly string[] {
    const lines: string[] = [];
    if (this.blocked && this.blocked.length > 0)
      lines.push(
        `허용 목록에 없는 호스트: ${this.blocked.join(', ')} (칸의 허용 목록은 배포할 때 egress/allow.txt로 더해요)`,
      );
    if (this.skipped) lines.push(`필요한 호스트가 막혀 돌리지 않은 준비 명령: ${this.skipped}`);
    if (this.repoHooks.problem)
      lines.push(`저장소의 훅을 쓰지 않았어요: ${this.repoHooks.problem}`);
    return lines;
  }

  /** 지도 만들기 일의 단락 (틀 project-map): 프로젝트 id와 러너가 읽은 스택 · 명령 */
  mapBrief(prompts: PromptPack, project: JobProject | null): string {
    const commands = Object.entries(this.detected.commands);
    return prompts.fill('project-map', {
      id: project?.id || null,
      name: project?.name || null,
      stack: this.detected.stack.length === 0 ? null : this.detected.stack.join(' · '),
      commands:
        commands.length === 0 ? null : commands.map(([n, l]) => `- ${n}: \`${l}\``).join('\n'),
    });
  }

  /**
   * 읽은 환경을 프로젝트에 알린다 (project_map_save의 detected: 빈 칸만 채우고 호스트는 늘 맞춘다, 작업 토큰으로).
   * 프로젝트의 스택이 비었거나 지도 만들기 일일 때만. 저장소의 훅 파일은 늘 알린다 (repo_hooks_save: 파일이 없으면 빈 훅,
   * 서버가 다시 검사해 before_tool을 판단하고 프로젝트 화면에 보인다). 못 알려도 일은 그대로 한다
   */
  async report(
    job: Job,
    project: JobProject | null,
    config: RunnerConfig,
    maps: boolean,
    log: RunLog,
  ): Promise<void> {
    if (!project?.id || !job.runToken) return;
    const client = new McpClient(config.mcpUrl, job.runToken);
    try {
      await client.call(CodeEnv.HOOKS_TOOL, {
        project_id: project.id,
        hooks: this.repoHooks.raw ?? {},
      });
    } catch (error) {
      log.info(`${job.taskId}: 저장소의 훅을 알리지 못했어요: ${(error as Error).message}`);
    }
    if (this.detected.empty || (!maps && project.stack.length > 0)) return;
    try {
      await client.call(CodeEnv.TOOL, {
        project_id: project.id,
        detected: true,
        stack: this.detected.stack,
        commands: this.detected.commands,
        hosts: this.detected.hosts,
        ...(this.blocked === null ? {} : { hosts_blocked: this.blocked }),
      });
    } catch (error) {
      log.info(
        `${job.taskId}: 읽은 환경을 프로젝트에 알리지 못했어요: ${(error as Error).message}`,
      );
    }
  }
}
