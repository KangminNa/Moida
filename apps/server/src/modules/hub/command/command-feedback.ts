import { BaseEntity, RuleViolation, TableEntity } from '../../platform';
import type { CommandFeedbackKind, CommandFeedbackNew, CommandFeedbackRow } from '../hub.tables';

// 명령 피드백 하나 (hub.command_feedback, T8b 2026-12-18, docs/허브.md 5e장). 끝난 스크립트마다 하나 (script_id 유일).
//   used · failed       명령으로 돈 것: 셈만 하고 바로 done (failed는 뒤에 오는 recovered의 짝)
//   recovered           명령이 실패한 뒤 같은 일에서 명령 없이 해낸 것: 큐에 넣어 그 명령의 새 판을 따져 본다
//   new_success         명령 없이 해낸 것: 큐에 넣어 새 명령으로 남길지 따져 본다
// 큐는 서버 러너(AI 없는 서버 대신 그 러너의 claude)가 하나씩 꺼내 save · skip으로 답한다. 지우지 않는다
export class CommandFeedback extends TableEntity<CommandFeedbackRow, CommandFeedbackNew> {
  /** 꺼낸 뒤 이만큼 답이 없으면 다시 큐로 */
  static readonly STALE_MS = 10 * 60 * 1000;
  /** 끝나고 이만큼 지나야 꺼낸다 (실패 뒤 곧 이어지는 해낸 스크립트를 recovered로 묶을 틈) */
  static readonly SETTLE_MS = 60 * 1000;
  /** 실패한 명령과 해낸 스크립트를 짝짓는 시간 */
  static readonly RECOVER_MS = 60 * 60 * 1000;

  static note(
    spaceId: string,
    hubId: string,
    scriptId: string,
    kind: CommandFeedbackKind,
    command: { id: string; revision: number } | null,
    now: Date,
  ): CommandFeedback {
    const queued = kind === 'recovered' || kind === 'new_success';
    return new CommandFeedback(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        hub_id: hubId,
        script_id: scriptId,
        kind,
        command_id: command?.id ?? null,
        command_revision: command?.revision ?? null,
        state: queued ? 'queued' : 'done',
        created_at: now,
        settled_at: queued ? null : now,
      },
      true,
    );
  }

  static restore(row: CommandFeedbackRow): CommandFeedback {
    return new CommandFeedback(row, false);
  }

  get spaceId(): string {
    return this.row.space_id;
  }

  get scriptId(): string {
    return this.row.script_id;
  }

  get kind(): CommandFeedbackKind {
    return this.row.kind;
  }

  get commandId(): string | null {
    return this.row.command_id;
  }

  /** 서버 러너가 꺼낸다 */
  take(now: Date): void {
    if (this.row.state !== 'queued') throw new RuleViolation('큐에 있는 것만 꺼내요');
    this.put('state', 'working');
    this.put('taken_at', now);
  }

  /** 꺼낸 지 오래면 다시 큐로 (러너가 죽었거나 답을 잃었다) */
  requeue(): void {
    this.put('state', 'queued');
    this.put('taken_at', null);
  }

  /** 새 명령 · 새 판을 남겼다 */
  kept(commandId: string, revision: number, note: string, now: Date): void {
    this.settle('done', note, now);
    this.put('result_command_id', commandId);
    this.put('result_revision', revision);
  }

  /** 남기지 않았다 (한 번뿐인 일 · 이미 있는 명령 · 규칙에 막힘) */
  skipped(note: string, now: Date): void {
    this.settle('skipped', note, now);
  }

  private settle(state: 'done' | 'skipped', note: string, now: Date): void {
    if (this.row.state !== 'working')
      throw new RuleViolation('꺼낸 것에만 답해요').because('not_working');
    this.put('state', state);
    this.put('result_note', note.slice(0, 500));
    this.put('settled_at', now);
  }
}
