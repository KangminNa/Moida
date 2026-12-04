import { BaseEntity, TableEntity } from '../../platform';
import type { HookSetNew, HookSetRow, HookSetSource } from '../task.tables';
import { HookSetView } from './hook.view';
import { HookRules, type HooksDoc, type SourcedRule } from './hook-rules.policy';

// 훅 한 벌 (task.hook_sets, docs/운영.md D28 · 13.5 P5): 출처(moida · project · repo)마다 한 줄.
// moida · project는 관리자가 고치거나 에이전트의 제안을 승인해 바뀌고, repo는 러너가 저장소의 .moida/hooks.json을 읽어 알린 것이다.
// 선언은 늘 HookRules.parse를 지나 저장된다 (어긋난 선언은 저장되지 않는다)
export class HookSet extends TableEntity<HookSetRow, HookSetNew> {
  static open(
    spaceId: string,
    projectId: string | null,
    source: HookSetSource,
    now: Date,
  ): HookSet {
    return new HookSet(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        project_id: projectId,
        source,
        hooks: {},
        created_at: now,
        updated_at: now,
      },
      true,
    );
  }

  static restore(row: HookSetRow): HookSet {
    return new HookSet(row);
  }

  /** 선언을 바꾼다 (검사한 뒤). 같은 선언이면 아무것도 적지 않는다 */
  replace(raw: unknown, now: Date): void {
    const hooks = HookRules.parse(raw);
    if (JSON.stringify(hooks) === JSON.stringify(this.row.hooks ?? {})) return;
    this.put('hooks', hooks);
    this.put('updated_at', now);
  }

  get hooks(): HooksDoc {
    return (this.row.hooks ?? {}) as HooksDoc;
  }

  /** before_tool 규칙에 출처를 붙여 */
  static rulesOf(rows: readonly Pick<HookSetRow, 'source' | 'hooks'>[]): SourcedRule[] {
    return rows.flatMap((r) =>
      ((r.hooks as HooksDoc).before_tool ?? []).map((rule) => ({ source: r.source, rule })),
    );
  }

  view(): HookSetView {
    return new HookSetView(this.row);
  }
}
