import type { Json } from './json';
import type { PromptPack } from './prompt-pack';

// 이번 실행의 세션 키 (next_jobs의 run, 기획서 결정 2026-11-17 "CLI 세션은 세션 키마다 재개한다").
// 서버가 정한 것: 세션 키, 세션 파일을 남겨도 되는지(keep), 재개 후보(같은 러너 · 같은 에이전트 설정의 앞 실행이 남긴 CLI 세션).
// 러너가 정한 것(started): 실제로 재개하는 세션(세션 파일이 있고 앞 실행이 잘 끝났을 때만).
// 세션 키가 없는 일(에이전트 없는 일)에는 없다.
export class JobLineage {
  constructor(
    readonly key: string,
    readonly keep: boolean,
    /** 서버의 재개 후보 CLI 세션. 없으면 null */
    readonly candidate: string | null,
    /** 러너가 재개하기로 한 CLI 세션. 새로 시작하면 null */
    readonly resumeFrom: string | null = null,
    /** 도는 도중에 온 말을 듣는 실행인가 (서버가 되돌려 알린다. 옛 서버면 없다) */
    readonly hears = false,
  ) {}

  /** next_jobs의 run. 없거나 세션 키가 비면 null */
  static from(run: Json): JobLineage | null {
    const key = run.text('lineage');
    if (!key) return null;
    const candidate = run.child('resume').optionalText('cli_session');
    return new JobLineage(key, run.flag('keep'), candidate, null, run.flag('hears'));
  }

  /** 러너가 정한 이번 실행 */
  started(resumeFrom: string | null): JobLineage {
    return new JobLineage(this.key, this.keep, this.candidate, resumeFrom, this.hears);
  }

  get resumed(): boolean {
    return this.resumeFrom !== null;
  }

  /** 맨 앞 단락: 재개한 실행이면 이어서 하는 실행이라는 머리글 (틀 resumed). 아니면 null */
  head(prompts: PromptPack): string | null {
    return this.resumed ? prompts.fill('resumed', {}) : null;
  }
}
