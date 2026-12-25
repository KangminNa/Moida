import { isCheckConfig } from './check-config';
import type { CodeSpec } from './code-spec';
import type { Replayed } from './git-repo';
import { RunResult } from './progress';
import type { PromptPack } from './prompt-pack';
import type { Redactor } from './redactor';
import type { StageCheck } from './stage-check';

// 코드 작업의 결과 글: 결과(submit_result)의 text, PR 본문, 머지 결재의 메모 (4단계).
// 검사는 마지막 검사다 (검증 고리 V: 떨어져 AI가 한 번 더 고쳤으면 그 뒤의 검사).
export class CodeReport {
  /** 결과에 싣는 출력의 끝부분 */
  private static readonly TAIL_MAX = 2_000;
  /** 파일 목록에서 보이는 수 */
  static readonly FILES_SHOWN = 30;
  /** 결과에 싣는 올린 파일 수 (서버는 앞에서부터 읽는다) */
  private static readonly FILES_SENT = 200;

  constructor(
    private readonly spec: CodeSpec,
    /** 기준 커밋 */
    private readonly baseSha: string,
    /** 올린 커밋 */
    private readonly head: string,
    private readonly files: readonly string[],
    readonly checks: readonly StageCheck[],
    /** AI의 마지막 답 */
    private readonly summary: string,
    /** 환경에서 알릴 줄 (허용 목록에 없는 호스트 등, CodeEnv.lines) */
    private readonly env: readonly string[] = [],
  ) {}

  /**
   * 일의 결과(submit_result): 글(PR을 열었으면 주소가 앞에)과 올린 파일 목록.
   * 파일 목록은 끝까지 모드의 끝 줄이 바뀐 시험 파일을 보인다 (2026-12-11 R2)
   */
  result(redactor: Redactor, url: string | null = null): RunResult {
    const text = url ? `${url}\n\n${this.text()}` : this.text();
    return RunResult.done(text, redactor).with({
      files: this.files.slice(0, CodeReport.FILES_SENT),
    });
  }

  /** 다시 얹은 앞 PR을 AI에게 알리는 단락 (틀 code-replay, 5단계) */
  static replayBrief(prompts: PromptPack, previous: Replayed, spec: CodeSpec, sha: string): string {
    const shown = previous.conflicts.slice(0, CodeReport.FILES_SHOWN);
    return prompts.fill('code-replay', {
      branch: spec.branch,
      base: spec.base,
      sha: sha.slice(0, 7),
      conflicts: shown.map((f) => `- ${f}`).join('\n'),
      more: previous.conflicts.length - shown.length,
    });
  }

  /** 결과 글 (PR 본문의 재료) */
  text(): string {
    const { spec, checks } = this;
    const lines = [
      `${spec.branch} 브랜치에 올렸어요 (${this.head.slice(0, 7)}, 파일 ${this.files.length}개)`,
      `기준: ${spec.base} (${this.baseSha.slice(0, 7)})`,
      '',
      '바꾼 파일:',
      ...CodeReport.list(this.files).map((f) => `- ${f}`),
    ];
    if (checks.length > 0) {
      const retried = checks.some((c) => c.retried);
      lines.push('', retried ? '검사 (떨어져 AI가 한 번 더 고친 뒤):' : '검사:');
      lines.push(...checks.map((c) => `- ${c.name}: ${c.how}`));
      for (const failed of checks.filter((c) => !c.ok))
        lines.push('', `--- ${failed.name}의 끝부분 ---`, CodeReport.tail(failed.tail));
    }
    if (this.env.length > 0) lines.push('', '환경:', ...this.env.map((l) => `- ${l}`));
    lines.push('', '요약:', this.summary || '(요약 없음)');
    return lines.join('\n');
  }

  /** 떨어진 검사가 남았으면 PR을 열지 않는 까닭과 출력 끝부분 (보기 검사 · 칸에서 돌릴 수 없던 것은 빼고). 없으면 null */
  red(): string | null {
    const red = this.checks.filter((c) => !c.ok && !c.advisory);
    if (red.length === 0) return null;
    const names = red.map((c) => c.name).join(', ');
    return [
      `검사가 떨어져 PR을 열지 않았어요 (${this.spec.branch}에는 올렸어요): ${names}`,
      ...red.map((c) => `--- ${c.name}의 끝부분 ---\n${CodeReport.tail(c.tail)}`),
    ].join('\n');
  }

  /** 머지 결재의 메모 */
  approvalNote(url: string): string {
    const failed = this.checks.filter((c) => !c.ok).map((c) => c.name);
    const checked =
      this.checks.length === 0
        ? '검사 명령 없음'
        : failed.length === 0
          ? CodeReport.passed(this.checks)
          : `실패한 검사: ${failed.join(', ')}`;
    const config = this.files.filter((f) => isCheckConfig(f));
    return [
      `PR: ${url}`,
      checked,
      // 검사가 돌리는 것 자체를 바꿨으면 통과만으로는 알 수 없다: 사람이 그 파일을 보게 한다 (2026-12-25)
      ...(config.length === 0
        ? []
        : [`검사 설정이 바뀌었어요. 먼저 봐 주세요: ${CodeReport.list(config).join(', ')}`]),
      'GitHub에서 리뷰 · 머지한 뒤 승인해 주세요.',
    ].join('\n');
  }

  /** 통과한 검사 수 (칸에서 돌릴 수 없던 것은 따로) */
  static passed(checks: readonly StageCheck[]): string {
    const skipped = checks.filter((c) => c.skipped).length;
    const ran = `검사 ${checks.length - skipped}개 통과`;
    return skipped === 0 ? ran : `${ran} · 칸에서 돌릴 수 없음 ${skipped}개`;
  }

  /** 보이는 만큼의 파일과 나머지 수 */
  static list(files: readonly string[]): readonly string[] {
    const shown = files.slice(0, CodeReport.FILES_SHOWN);
    const rest = files.length - shown.length;
    return rest > 0 ? [...shown, `외 ${rest}개`] : shown;
  }

  /** 출력의 끝부분 (setup · 검사) */
  static tail(output: string): string {
    return output.slice(-CodeReport.TAIL_MAX) || '(출력 없음)';
  }
}
