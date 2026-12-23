import type { TaskRow } from '../task.tables';

type Payload = Readonly<Record<string, unknown>>;
/** 나눈 일 한 줄 (PartCopyRepository.partRows) */
export type PartRow = Pick<TaskRow, 'id' | 'space_id' | 'runs_on' | 'status' | 'payload'>;
/** 세션의 사본 (대화의 지금 자리) */
export interface PartBase {
  readonly chatId: string;
  readonly hubId: string;
  readonly source: string;
  readonly workspaceId: string;
  readonly path: string;
}
/** payload.part: 이 일의 사본과 세션의 사본에 합치기의 자리 */
export interface PartMark {
  readonly id: string;
  /** 합칠 곳: 세션의 사본 (id · 폴더) */
  readonly parentId: string;
  readonly into: string;
  readonly ready: boolean;
  /** 아직 합치지 않았으면 null. waiting · checking이면 앱의 답을 기다림 */
  readonly merge: string | null;
  readonly files: readonly string[];
  readonly error: string | null;
}

// 나눈 일의 사본 (O4a 2026-12-23, docs/허브.md 5s): 사본에서 일하는 세션이 나누면 일마다 사본 하나를 따로 갖고, 끝나면 앱이
// 세션의 사본에 합친다. 검증 · 고치기(SubtaskVerify)는 그 일의 사본을 이어 쓰고, 그것까지 끝나야 합친다. 상태 없음
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 규칙 한 곳. PartCopies · 처리기 · 뷰가 쓴다
export class PartCopy {
  private static readonly OPEN = ['queued', 'running', 'waiting'];
  private static readonly ASKING = ['waiting', 'checking', 'closing'];
  /** 세션의 일이 끝난 뒤 한 번 더 볼 것: Moda가 직접 합쳤을 수 있다 */
  private static readonly AGAIN = ['conflict', 'left', 'failed'];

  static of(payload: unknown): PartMark | null {
    return ((payload as { part?: PartMark } | null)?.part ?? null) as PartMark | null;
  }

  /** 새 사본을 가질 일의 payload. 준비되기 전에는 빌려주지 않는다 (heldByFolder) */
  static start(payload: Payload, base: PartBase, copy: { id: string; branch: string }): Payload {
    const { workspaceId: parentId, path: into, source } = base;
    const part: PartMark = {
      id: copy.id,
      parentId,
      into,
      ready: false,
      merge: null,
      files: [],
      error: null,
    };
    return { ...payload, workDir: into, copy: { source, branch: copy.branch }, part };
  }

  /** 검증 · 고치기가 이어 쓸 자리 */
  static handed(payload: unknown): Record<string, unknown> {
    if (PartCopy.of(payload) === null) return {};
    const { part, workDir, copy } = payload as Payload;
    return { part, workDir, copy };
  }

  static placed(payload: Payload, path: string): Record<string, unknown> {
    return { ...payload, workDir: path, part: { ...PartCopy.of(payload), ready: true } };
  }

  static marked(
    payload: Payload,
    merge: string,
    files: readonly string[] = [],
    error: string | null = null,
  ): Record<string, unknown> {
    // 고르지 않은 후보의 폴더가 남아도(비밀 파일) 합칠 것은 아니다
    const kept = PartCopy.rival(payload)?.passed && PartCopy.AGAIN.includes(merge);
    const part = { ...PartCopy.of(payload), merge: kept ? 'passed' : merge, files, error };
    return { ...payload, part };
  }

  /** 고르지 않은 후보로 (O4b): 앱이 그 사본을 치운다 */
  static passed(payload: Payload): Record<string, unknown> {
    const rival = { ...PartCopy.rival(payload), passed: true };
    return PartCopy.marked({ ...payload, rival }, 'closing');
  }

  private static rival(payload: unknown): { passed?: boolean } | null {
    return (payload as { rival?: { passed?: boolean } } | null)?.rival ?? null;
  }

  /**
   * 사본 하나를 쓰는 일들(원래 일 · 검증 · 고치기)이 다 끝났으면 할 일: 끝낸 일이 있으면 합치기(merge),
   * 모두 실패 · 취소면 확인만(check, 바뀐 것이 없는 사본을 치운다). again: 세션의 일이 끝나 다시 본다
   */
  static next(rows: readonly PartRow[], again: boolean): 'merge' | 'check' | null {
    const mark = PartCopy.of(rows[0]?.payload);
    // 후보(O4b)는 고르기 전에 합치지 않고, 고르지 않은 것은 끝까지 합치지 않는다
    const rival = PartCopy.rival(rows[0]?.payload);
    if (rival && (rival.passed || mark?.merge === null)) return null;
    if (!mark?.ready || rows.some((r) => PartCopy.OPEN.includes(r.status))) return null;
    if (mark.merge !== null) return again && PartCopy.AGAIN.includes(mark.merge) ? 'check' : null;
    return rows.some((r) => r.status === 'done' && !PartCopy.checks(r)) ? 'merge' : 'check';
  }

  /** 앱의 답을 기다리는 자리인가 */
  static asking(merge: string): boolean {
    return PartCopy.ASKING.includes(merge);
  }

  /** 다시 합칠 수 있는가 (사람이 누름) */
  static stuck(payload: unknown): boolean {
    return PartCopy.AGAIN.includes(PartCopy.of(payload)?.merge ?? '');
  }

  /**
   * 앞 단계를 기다리는 일 · 위 작업이 보는 상태: 끝냈어도 합치기 전이면 gathering(아직), 합치지 못했으면 failed.
   * 합친 것은 끝난 것이다
   */
  static standing(row: PartRow): string {
    const mark = PartCopy.of(row.payload);
    if (row.status !== 'done' || mark === null || PartCopy.checks(row)) return row.status;
    if (mark.merge === null || PartCopy.ASKING.includes(mark.merge)) return 'gathering';
    return PartCopy.AGAIN.includes(mark.merge) ? 'failed' : row.status;
  }

  /** 검증 일은 고치지 않는다 */
  private static checks(row: PartRow): boolean {
    return typeof (row.payload as Payload | null)?.verifyOf === 'string';
  }
}
