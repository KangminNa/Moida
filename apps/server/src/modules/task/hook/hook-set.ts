import { BaseEntity, RuleViolation, TableEntity } from '../../platform';
import type { HookSetNew, HookSetRow, HookSetSource } from '../task.tables';
import { HookSetView } from './hook.view';
import { HookHold } from './hook-hold.policy';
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
    this.keep(HookRules.parse(raw), now);
  }

  private keep(hooks: HooksDoc, now: Date): void {
    if (JSON.stringify(hooks) === JSON.stringify(this.row.hooks ?? {})) return;
    this.put('hooks', hooks);
    this.put('updated_at', now);
  }

  /**
   * 저장소 파일의 선언 (작업 토큰으로 온다): 빠지거나 풀린 규칙은 held로 남긴다. 새로 남긴 것이 있으면 true.
   */
  replaceFile(raw: unknown, now: Date): boolean {
    const hooks = HookRules.parse(raw);
    const was = this.hooks.held ?? [];
    const held = HookHold.held(
      [...was, ...(this.hooks.before_tool ?? [])],
      hooks.before_tool ?? [],
    );
    this.keep(held.length === 0 ? hooks : { ...hooks, held }, now);
    return held.length > was.length;
  }

  /** 관리자가 빼기를 받아들인다: 저장소 파일에 없는 규칙을 지운다 */
  releaseHeld(now: Date): void {
    const { held, ...hooks } = this.hooks;
    if (!held) throw new RuleViolation('빼기를 기다리는 규칙이 없어요');
    this.keep(hooks, now);
  }

  get hooks(): HooksDoc {
    return (this.row.hooks ?? {}) as HooksDoc;
  }

  /** before_tool 규칙에 출처를 붙여 (사람이 빼기 전까지 지키는 것도 함께) */
  static rulesOf(rows: readonly Pick<HookSetRow, 'source' | 'hooks'>[]): SourcedRule[] {
    return rows.flatMap((r) => {
      const { before_tool = [], held = [] } = r.hooks as HooksDoc;
      return [...held, ...before_tool].map((rule) => ({ source: r.source, rule }));
    });
  }

  view(): HookSetView {
    return new HookSetView(this.row);
  }
}
