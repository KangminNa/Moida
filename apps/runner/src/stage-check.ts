import type { StepOutput } from './agent-user';
import type { Job } from './job';
import { Clip } from './progress';
import type { PromptPack } from './prompt-pack';
import type { Redactor } from './redactor';

// 하네스의 검사 하나 (검증 고리 V). AI CLI가 잘 끝난 뒤 칸의 단계가 돌린다 (SandboxStage.check):
// 코드 작업은 검사 명령(checks), 만들기 작업은 outputs 폴더의 파일.
// 떨어지면 JobRun이 같은 작업 폴더에서 AI에게 되돌리고(틀 check-fix, 2번까지 · 보기 검사만 떨어졌으면 1번) 다시 검사한 뒤 끝낸다.
// 결과(submit_result)의 result.checks로 서버에 가고, 결과 카드가 항목 옆에 보인다.
export class StageCheck {
  /** 출력의 끝부분: 마지막 60줄, 4,000자까지 */
  private static readonly TAIL_LINES = 60;
  private static readonly TAIL_MAX = 4_000;
  /** 서버가 받는 result.checks 한도 (SubmitResultInput) */
  private static readonly NAME_MAX = 200;
  private static readonly HOW_MAX = 80;
  private static readonly SENT_MAX = 20;
  /** 다시 맡길 때 AI에게 보이는 앞 실행의 마지막 답 */
  private static readonly SUMMARY_MAX = 2_000;
  /** 검사 · 훅에 떨어졌을 때 같은 자리에서 AI에게 되돌리는 횟수 (P5, 최대 2번: 고치지 못하는 일에 구독을 계속 쓰지 않게) */
  private static readonly CHECK_RETRIES = 2;
  /**
   * 칸에서 돌릴 수 없는 검사가 알리는 끝 코드 (sysexits의 EX_CONFIG, 2026-12-14): 떨어진 것으로 세지 않고
   * "돌릴 수 없음"으로 적는다. 예: Moida의 pnpm test는 docker가 없는 칸에서 이 코드로 끝난다
   */
  static readonly CANNOT_RUN = 78;
  static readonly CANNOT_RUN_HOW = '돌릴 수 없음 (칸 환경)';
  /** 보기 검사(advisory)만 떨어졌을 때는 한 번만 (2026-12-04: 일을 실패로 끝내지 않는 검사에 사용량을 더 쓰지 않게) */
  private static readonly ADVICE_RETRIES = 1;

  private constructor(
    /** 검사 이름 (코드 작업은 명령 그대로) */
    readonly name: string,
    readonly ok: boolean,
    /** 끝난 모습 (통과 · 코드 1 · 시간 초과 · 없음 …) */
    readonly how: string,
    /** 출력의 끝부분. 토큰을 지운 뒤다 (AI에게 다시 보이고 결과 글 · PR 본문에 싣는다) */
    readonly tail: string,
    /** AI에게 한 번 더 고치게 한 뒤의 검사인가 */
    readonly retried = false,
    /** 떨어져도 일을 실패로 끝내지 않는 보기 검사(디자인 · 화면): 되돌림은 한 번만 (retriesFor) */
    readonly advisory = false,
  ) {}

  /** 러너가 직접 본 것 (출력이 아니라 러너가 쓴 글이라 지울 것이 없다). why: 떨어졌을 때만 AI에게 보일 까닭 */
  static seen(name: string, ok: boolean, how: string, why: string): StageCheck {
    return new StageCheck(name, ok, how, ok ? '' : why);
  }

  /** 러너가 직접 본 보기 검사 (디자인 기준 · 디자인 문서 · 참고 비교 · 결과 화면). 떨어져도 되돌림은 한 번만 */
  static advice(name: string, ok: boolean, how: string, why: string): StageCheck {
    return new StageCheck(name, ok, how, ok ? '' : why, false, true);
  }

  /** agent로 돌린 검사 명령 하나의 끝. 토큰을 먼저 지우고 자른다: 자른 뒤에는 토큰 일부가 남을 수 있다 */
  static ofStep(command: string, out: StepOutput, redactor: Redactor): StageCheck {
    const lines = redactor.clean(out.tail).trim().split('\n');
    const tail = lines.slice(-StageCheck.TAIL_LINES).join('\n').slice(-StageCheck.TAIL_MAX);
    if (out.code === StageCheck.CANNOT_RUN && !out.timedOut && !out.aborted)
      return new StageCheck(command, true, StageCheck.CANNOT_RUN_HOW, tail);
    return new StageCheck(command, out.ok, out.how, tail);
  }

  /** 칸에서 돌릴 수 없어 건너뛴 검사 (떨어진 것이 아니다) */
  get skipped(): boolean {
    return this.how === StageCheck.CANNOT_RUN_HOW;
  }

  /** AI에게 한 번 더 맡긴 뒤의 검사로 */
  asRetried(): StageCheck {
    return new StageCheck(this.name, this.ok, this.how, this.tail, true, this.advisory);
  }

  /** submit_result의 result.checks 항목. 이름 · 끝난 모습은 서버의 한도로 자른다 */
  toJSON(): object {
    return {
      name: Clip.text(this.name, StageCheck.NAME_MAX) || '(이름 없음)',
      ok: this.ok,
      how: Clip.text(this.how, StageCheck.HOW_MAX) || '(모름)',
      retried: this.retried,
    };
  }

  /** 결과에 더할 칸 (RunResult.with). 검사가 없으면 빈 칸 */
  /** 떨어진 검사로 정하는 되돌림 한도: 없으면 0, 보기 검사만이면 1, 그 밖이 있으면 2 */
  static retriesFor(checks: readonly StageCheck[]): number {
    const failed = checks.filter((c) => !c.ok);
    if (failed.length === 0) return 0;
    return failed.every((c) => c.advisory) ? StageCheck.ADVICE_RETRIES : StageCheck.CHECK_RETRIES;
  }

  static resultOf(checks: readonly StageCheck[]): Readonly<Record<string, unknown>> {
    return checks.length === 0 ? {} : { checks: checks.slice(0, StageCheck.SENT_MAX) };
  }

  /**
   * 검사에 떨어져 AI에게 한 번 더 줄 일 (틀 check-fix): 지시만 바꾸고 단락 · 작업 폴더 · 작업 토큰은 그대로.
   * summary: 앞 실행의 마지막 답
   */
  static retryJob(
    job: Job,
    prompts: PromptPack,
    summary: string,
    checks: readonly StageCheck[],
  ): Job {
    const brief = summary.trim().slice(0, StageCheck.SUMMARY_MAX);
    const failures = checks.filter((c) => !c.ok).map((c) => c.failure());
    return job.withInstruction(
      prompts.fill('check-fix', {
        title: job.title,
        instruction: job.instruction,
        summary: brief || null,
        failures: failures.join('\n\n'),
      }),
    );
  }

  /** 떨어진 검사 하나: 이름과 끝난 모습, 출력의 끝부분 (출력 속의 ```에 닫히지 않게 더 긴 울타리로) */
  private failure(): string {
    const body = this.tail || '(출력 없음)';
    const longest = Math.max(0, ...[...body.matchAll(/`+/g)].map((m) => m[0].length));
    const fence = '`'.repeat(Math.max(3, longest + 1));
    return `- ${this.name}: ${this.how}\n${fence}\n${body}\n${fence}`;
  }
}
