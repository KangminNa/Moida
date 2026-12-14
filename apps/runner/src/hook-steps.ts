import type { AgentUser } from './agent-user';
import type { HookLine, JobHooks } from './job-hooks';
import { RunEvent } from './progress';
import type { PromptPack } from './prompt-pack';
import type { Redactor } from './redactor';
import { RepoHooks } from './repo-hooks';
import type { SandboxRoom } from './sandbox-room';
import { StageCheck } from './stage-check';

/** 칸에서 돌릴 명령 하나: 이름은 일 기록 · 결과의 검사 이름 (훅이면 지점과 출처를 붙인다) */
export interface HookStep {
  name: string;
  line: string;
}

/** 돌린 명령들의 끝. aborted: 그만두게 해 돌린 데까지 */
export interface HookStepsRun {
  checks: StageCheck[];
  aborted: boolean;
}

/**
 * 검증 묶음 · 에이전트 훅의 명령을 칸에서 돌린다 (docs/운영.md D28 · 13.5 P5). 코드 · 만들기 칸의 단계가 쓴다.
 * 차례: 시작할 때 setup → on_start.run (하나라도 떨어지면 AI를 띄우지 않는다),
 * 끝낼 때 after_change(포맷 · 린트) → 검사(저장소 설정 · 프로젝트 · 스택의 검증 묶음) → before_finish.
 * 끝낼 때의 명령이 떨어지면 JobRun이 같은 자리에서 AI에게 되돌린다 (최대 2번, check-fix).
 * 출처는 Moida 전체(moida) → 프로젝트(project) → 저장소 파일(repo) 순서. 명령은 늘 agent 사용자로, 시간 한도 안에서,
 * 출력은 토큰을 지운 뒤 끝부분만 남는다 (StageCheck.ofStep)
 */
export class HookSteps {
  constructor(
    private readonly job: JobHooks,
    private readonly repo: RepoHooks = RepoHooks.NONE,
  ) {}

  /** 시작할 때 돌릴 것: setup(저장소 설정 · 프로젝트 · 스택에서 정한 것) 다음 on_start.run */
  start(setup: string | null): HookStep[] {
    return [
      ...(setup === null ? [] : [{ name: 'setup', line: setup }]),
      ...HookSteps.named('on_start', [...this.job.onStart, ...this.repo.onStart]),
    ];
  }

  /** 끝낼 때 돌릴 것: after_change → 검사 명령 → before_finish */
  finish(checks: readonly string[]): HookStep[] {
    return [
      ...HookSteps.named('after_change', [...this.job.afterChange, ...this.repo.afterChange]),
      ...checks.map((line) => ({ name: line, line })),
      ...HookSteps.named('before_finish', [...this.job.beforeFinish, ...this.repo.beforeFinish]),
    ];
  }

  /** 저장소 파일의 훅 단락 (틀 hooks, 코드 작업만): on_start.note와 끝낼 때 돌릴 명령. 없으면 빈 글 */
  repoPart(prompts: PromptPack): string {
    const checks = [...this.repo.afterChange, ...this.repo.beforeFinish];
    if (this.repo.note === '' && checks.length === 0) return '';
    return prompts.fill('hooks', {
      notes: this.repo.note === '' ? null : `- (repo) ${this.repo.note}`,
      checks: checks.length === 0 ? null : checks.map((c) => `- \`${c.line}\` (repo)`).join('\n'),
    });
  }

  /**
   * 명령들을 차례로 돈다. stopOnFail이면 처음 떨어진 데서 멈춘다 (시작할 때).
   * 떨어진 훅은 일 기록에 "훅 지점(출처)"로 남는다
   */
  static async run(
    agent: AgentUser,
    room: SandboxRoom,
    steps: readonly HookStep[],
    options: {
      timeoutMs: number;
      signal: AbortSignal;
      note: (event: RunEvent) => void;
      redactor: Redactor;
      stopOnFail: boolean;
    },
  ): Promise<HookStepsRun> {
    const checks: StageCheck[] = [];
    for (const step of steps) {
      if (options.signal.aborted) return { checks, aborted: true };
      options.note(new RunEvent(RunEvent.READ, `검사: ${step.name}`, 0));
      const out = await agent.run(step.line, {
        cwd: room.workDir,
        env: room.env(),
        timeoutMs: options.timeoutMs,
        signal: options.signal,
      });
      if (out.aborted) return { checks, aborted: true };
      const check = StageCheck.ofStep(step.name, out, options.redactor);
      const kind = check.ok ? RunEvent.RESULT : RunEvent.ERROR;
      options.note(new RunEvent(kind, `검사 ${step.name}: ${check.how}`, 0));
      checks.push(check);
      if (!check.ok && options.stopOnFail) break;
    }
    return { checks, aborted: false };
  }

  private static named(point: string, lines: readonly HookLine[]): HookStep[] {
    return lines.map((l) => ({ name: `훅 ${point}(${l.source}): ${l.line}`, line: l.line }));
  }
}
