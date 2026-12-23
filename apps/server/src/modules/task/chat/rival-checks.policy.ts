import { BaseEntity, Conflict } from '../../platform';
import { PartCopy } from '../task/part-copy.policy';
import type { TaskRow } from '../task.tables';
import { ChatRival, type RivalRow } from './chat-rival.policy';

/** 이벤트 task.workspace.check의 칸. workspaceIds가 비면 돌던 테스트를 멈추기만 한다 */
interface CheckAsk extends Readonly<Record<string, unknown>> {
  readonly batchId: string;
  readonly parentId: string;
  readonly workspaceIds: readonly string[];
}

// 후보마다 같은 테스트를 언제 돌리고 멈추는가 (O4c 2026-12-23, docs/허브.md 5u). 무엇을 돌리는지는 hub가 안다. 상태 없음
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 규칙 한 곳
export class RivalChecks {
  static readonly TOPIC = 'task.workspace.check';

  /** 끝까지 한 후보의 사본들 */
  static of(rows: readonly RivalRow[]): CheckAsk {
    const parts = rows.filter((r) => ChatRival.ready(r)).map((r) => PartCopy.of(r.payload));
    const found = parts.filter((p) => p !== null);
    return {
      batchId: BaseEntity.newId(),
      parentId: found[0]?.parentId ?? '',
      workspaceIds: found.map((p) => p.id),
    };
  }

  /** 고르거나 그만둘 때 한 번: 아직 치우지 않은 후보가 있으면 멈추라고 한다 */
  static halt(
    rows: readonly RivalRow[],
    keep: string | null,
  ): { spaceId: string; ask: CheckAsk } | null {
    const row = rows.find((r) => r.id !== keep && PartCopy.of(r.payload)?.merge === null);
    const part = PartCopy.of(row?.payload);
    if (!row || !part) return null;
    const ask = { batchId: BaseEntity.newId(), parentId: part.parentId, workspaceIds: [] };
    return { spaceId: row.space_id, ask };
  }

  static assertAgain(turn: Pick<TaskRow, 'status' | 'payload'>, rows: readonly RivalRow[]): void {
    if (ChatRival.of(turn.payload)?.picked !== undefined || turn.status !== 'waiting')
      throw new Conflict('이미 고른 회차예요').because('already_picked');
    if (rows.length === 0 || rows.some((r) => ChatRival.open(r)))
      throw new Conflict('후보가 모두 끝난 뒤에 돌려 주세요').because('rivals_running');
  }
}
