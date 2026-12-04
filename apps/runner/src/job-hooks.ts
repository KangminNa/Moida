import type { Job } from './job';
import type { Json } from './json';
import type { PromptPack } from './prompt-pack';

/** 출처가 붙은 명령 한 줄 (moida: Moida 전체 · project: 프로젝트 · repo: 저장소의 .moida/hooks.json) */
export interface HookLine {
  source: string;
  line: string;
}

/**
 * 에이전트 훅 (next_jobs의 hooks, docs/운영.md D28 · 13.5 P5): 관리자가 정한 Moida 전체 · 프로젝트의 훅.
 * on_start의 글은 지시문에 붙이고(틀 hooks), 명령(on_start.run · after_change · before_finish)은 칸의 단계가 돌린다 (HookSteps).
 * before_tool은 서버가 MCP 입구에서 판단하므로 러너에게 오지 않는다. 저장소 파일의 훅은 러너가 직접 읽는다 (RepoHooks)
 */
export class JobHooks {
  static readonly EMPTY = new JobHooks([], [], [], []);

  private constructor(
    readonly notes: readonly { source: string; text: string }[],
    readonly onStart: readonly HookLine[],
    readonly afterChange: readonly HookLine[],
    readonly beforeFinish: readonly HookLine[],
  ) {}

  static from(raw: Json): JobHooks | null {
    const value = raw.field('hooks');
    if (typeof value !== 'object' || value === null) return null;
    const hooks = raw.child('hooks');
    const lines = (key: string): HookLine[] =>
      hooks.list(key).flatMap((l) => {
        const line = l.text('line').trim();
        return line === '' ? [] : [{ source: l.text('source') || 'moida', line }];
      });
    const notes = hooks.list('notes').flatMap((n) => {
      const text = n.text('text').trim();
      return text === '' ? [] : [{ source: n.text('source') || 'moida', text }];
    });
    const made = new JobHooks(
      notes,
      lines('on_start'),
      lines('after_change'),
      lines('before_finish'),
    );
    return made.empty ? null : made;
  }

  /** 그 일의 훅 (next_jobs의 hooks). 없으면 빈 훅 */
  static of(job: Job): JobHooks {
    return job.notes.find((n): n is JobHooks => n instanceof JobHooks) ?? JobHooks.EMPTY;
  }

  get empty(): boolean {
    return (
      this.notes.length === 0 &&
      this.onStart.length === 0 &&
      this.afterChange.length === 0 &&
      this.beforeFinish.length === 0
    );
  }

  /** 지시문 단락 (틀 hooks): 지킬 것(on_start의 글)과 끝내기 전에 러너가 돌리는 검사 */
  part(prompts: PromptPack): string {
    const checks = [...this.afterChange, ...this.beforeFinish];
    return prompts.fill('hooks', {
      notes:
        this.notes.length === 0
          ? null
          : this.notes.map((n) => `- (${n.source}) ${n.text}`).join('\n'),
      checks:
        checks.length === 0 ? null : checks.map((c) => `- \`${c.line}\` (${c.source})`).join('\n'),
    });
  }
}
