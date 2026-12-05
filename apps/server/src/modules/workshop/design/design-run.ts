import { BaseEntity, TableEntity } from '../../platform';
import type { DesignRunNew, DesignRunRow } from '../workshop.tables';

// Penpot MCP에 보낸 코드 하나 (workshop.design_runs, docs/작업장.md 14.7, W3f-1): 추가만. 누가(에이전트 · 회원의 AI) ·
// 어느 일 · 어느 검토에서, 코드와 결과(앞 2000자) · 걸린 시간. 검토 일의 실행은 교정으로 센다 (review_empty)
export class DesignRun extends TableEntity<DesignRunRow, DesignRunNew> {
  static readonly RESULT_MAX = 2000;

  static record(
    at: { spaceId: string; roomId: string; itemId: string; aiFileId: string },
    by: { kind: DesignRunRow['actor_kind']; id: string | null; taskId: string | null },
    run: { code: string; note: string | null; reviewId: string | null },
    outcome: { ok: boolean; result: string; ms: number },
    now: Date,
  ): DesignRun {
    return new DesignRun(
      {
        id: BaseEntity.newId(),
        space_id: at.spaceId,
        room_id: at.roomId,
        item_id: at.itemId,
        ai_file_id: at.aiFileId,
        actor_kind: by.kind,
        actor_id: by.id,
        task_id: by.taskId,
        review_id: run.reviewId,
        code: run.code,
        note: run.note,
        ok: outcome.ok,
        result: outcome.result.slice(0, DesignRun.RESULT_MAX),
        ms: Math.max(0, Math.round(outcome.ms)),
        created_at: now,
      },
      true,
    );
  }

  static restore(row: DesignRunRow): DesignRun {
    return new DesignRun(row);
  }
}
