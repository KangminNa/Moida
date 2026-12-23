import type { Json } from './json';

/** 나눈 일의 사본을 세션의 사본에 합친 결과 (O4a 2026-12-23, docs/허브.md 5s, next_jobs의 subtask_results[].merge) */
export class SubtaskMerge {
  constructor(
    readonly state: string,
    readonly branch: string,
    readonly files: readonly string[],
    readonly error: string | null,
  ) {}

  /** 자기 사본이 없는 일 · 옛 서버면 null */
  static from(raw: Json): SubtaskMerge | null {
    const state = raw.optionalText('state');
    const branch = raw.optionalText('branch');
    if (state === null || branch === null) return null;
    return new SubtaskMerge(state, branch, raw.texts('files'), raw.optionalText('error'));
  }

  /** 틀 subtask의 칸: 합쳤거나 바뀐 것이 없으면 알리기만, 합치지 못했으면 내가 할 일을 함께 */
  static flags(merge: SubtaskMerge | null): Record<string, string | boolean | null> {
    const state = merge?.state ?? null;
    return {
      branch: merge?.branch ?? null,
      merged: state === 'merged',
      unchanged: state === 'none',
      conflict: state === 'conflict',
      unmerged: state === 'left' || state === 'failed',
      mergeFiles: merge?.files.map((file) => `- ${file}`).join('\n') || null,
      mergeError: merge?.error ?? null,
    };
  }
}
