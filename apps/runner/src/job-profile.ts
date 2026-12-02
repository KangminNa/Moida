import type { Json } from './json';
import type { PromptPack } from './prompt-pack';

/** 블록 (서버 task.profile_notes.block) */
const BLOCKS = ['me', 'company', 'work'] as const;

/**
 * 나에 대한 기록 (next_jobs의 profile, Moida 2 S4b, docs/운영.md 7장): 관리자 · 회사 · 일하는 방식의 한 줄 사실.
 * 모든 에이전트의 일에 역할 소개 바로 다음으로 싣는다 (틀 profile: 블록마다 확정 · 추정을 따로)
 */
export class JobProfile {
  constructor(readonly lines: readonly { block: string; body: string; inferred: boolean }[]) {}

  static from(rows: readonly Json[]): JobProfile | null {
    const lines = rows
      .map((r) => ({
        block: r.text('block'),
        body: r.text('body').trim(),
        inferred: r.text('certainty') === 'inferred',
      }))
      .filter((l) => l.body !== '' && (BLOCKS as readonly string[]).includes(l.block));
    return lines.length === 0 ? null : new JobProfile(lines);
  }

  /** 지시문 단락 (틀 profile): 블록 · 확정/추정마다 "- 줄" 목록, 없으면 null */
  part(prompts: PromptPack): string {
    const values: Record<string, string | null> = {};
    for (const block of BLOCKS)
      for (const inferred of [false, true]) {
        const lines = this.lines.filter((l) => l.block === block && l.inferred === inferred);
        values[inferred ? `${block}Guess` : block] =
          lines.length === 0 ? null : lines.map((l) => `- ${l.body}`).join('\n');
      }
    return prompts.fill('profile', values);
  }
}
