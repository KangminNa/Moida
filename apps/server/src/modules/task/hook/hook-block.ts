import { BaseEntity, TableEntity } from '../../platform';
import type { HookBlockNew, HookBlockRow } from '../task.tables';
import { HookRules, type SourcedRule } from './hook-rules.policy';

// before_tool 훅이 막거나 승인을 올린 기록 한 줄 (task.hook_blocks, docs/운영.md 13.5 P5). 추가만 한다:
// 프로젝트 화면의 최근 막힘과 일 기록에 보인다
export class HookBlock extends TableEntity<HookBlockRow, HookBlockNew> {
  static open(
    spaceId: string,
    projectId: string | null,
    taskId: string,
    tool: string,
    hit: SourcedRule,
    now: Date,
  ): HookBlock {
    return new HookBlock(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        project_id: projectId,
        task_id: taskId,
        tool: tool.slice(0, 100),
        action: hit.rule.action,
        source: hit.source,
        reason: hit.rule.reason.slice(0, HookRules.REASON_MAX),
        created_at: now,
      },
      true,
    );
  }

  static restore(row: HookBlockRow): HookBlock {
    return new HookBlock(row);
  }
}
