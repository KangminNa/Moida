import { readSpent, type Spent } from './spent';

/** 러너가 알리는 지금 하는 일 한 줄 (apps/runner AppLive) */
export interface LiveLine {
  readonly taskId: string;
  readonly chatId: string | null;
  readonly title: string;
  readonly doing: string;
  readonly thought: string;
  /** 쓰는 중인 답의 끝부분 */
  readonly text: string;
  /** ready면 준비가 끝나 걸린 시간만 온 줄이다 */
  readonly state: string;
  readonly spent: Spent | null;
  /** 일하는 폴더 (없는 일이면 null) */
  readonly dir: string | null;
  /** 앞 줄 뒤로 AI의 편집 도구가 고친 파일 (전체 경로) */
  readonly files: readonly string[];
}

/** 모양이 틀리면 null */
export function readLive(body: string): LiveLine | null {
  let got: Record<string, unknown> | null;
  try {
    got = JSON.parse(body) as Record<string, unknown> | null;
  } catch {
    return null;
  }
  const text = (k: string) => (typeof got?.[k] === 'string' ? (got[k] as string) : '');
  const taskId = text('taskId');
  if (!taskId) return null;
  return {
    taskId,
    chatId: text('chatId') || null,
    title: text('title'),
    doing: text('doing'),
    thought: text('thought'),
    text: text('text'),
    state: text('state'),
    spent: readSpent(got?.spent),
    dir: text('dir') || null,
    files: Array.isArray(got?.files) ? got.files.filter((f) => typeof f === 'string') : [],
  };
}
