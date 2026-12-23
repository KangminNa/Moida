import type { Json } from './json';
import type { PromptPack } from './prompt-pack';

/**
 * 사본에서 하는 일 (O2 2026-12-22, docs/허브.md 5n, payload.chat.copy · 나눈 일은 payload.copy): 작업 폴더가 사람의 원본이 아니라
 * 그 저장소의 사본(git worktree)이고 자기 브랜치가 있다는 것을 알린다. 사본은 앱이 만들고, 세션의 것은 사람이 · 나눈 일의 것은 다 합치면 앱이 지운다
 */
export class JobCopy {
  constructor(
    readonly source: string,
    readonly branch: string,
    /** 나눈 일 하나의 사본인가 (O4a, payload.part). 아니면 세션의 사본 */
    readonly split = false,
    /** 같은 일을 맡은 후보의 사본인가 (O4b): 합치기 이야기는 틀 rival이 한다 */
    readonly rival = false,
  ) {}

  static from(payload: Json): JobCopy | null {
    const chat = payload.child('chat').child('copy');
    const copy = chat.optionalText('source') === null ? payload.child('copy') : chat;
    const source = copy.optionalText('source');
    const branch = copy.optionalText('branch');
    const part = payload.child('part').optionalText('id') !== null;
    const rival = payload.child('rival').number('count') > 0;
    return source === null || branch === null
      ? null
      : new JobCopy(source, branch, part && !rival, rival);
  }

  /** 지시문 단락 (틀 copy) */
  part(prompts: PromptPack): string {
    return prompts.fill('copy', {
      source: this.source,
      branch: this.branch,
      part: this.split,
      session: !this.split && !this.rival,
    });
  }
}
