import { TableEntity } from '../../platform';
import { CommandLine } from '../check-command/command-line.policy';
import type { CheckNew, CheckRow, CheckState } from '../hub.tables';

/** 앱이 알린 것 (check.state). null은 아직 모르는 칸 */
export interface CheckReport {
  readonly state: CheckState;
  readonly commit: string | null;
  readonly exit: number | null;
  readonly ms: number | null;
  readonly tail: string | null;
  readonly testFiles: number | null;
  readonly error: string | null;
}

interface CheckPlan {
  readonly hubId: string;
  readonly batchId: string;
  readonly prepare: string;
  readonly test: string;
}

// 사본 하나에서 테스트를 한 번 돌린 것 (hub.checks, O4c 2026-12-23, docs/허브.md 5u).
//   waiting → preparing → testing → passed(종료 코드 0) · failed · broken(돌리지 못함), 그 사이 어디서든 stopped
export class Check extends TableEntity<CheckRow, CheckNew> {
  static readonly OPEN: readonly CheckState[] = ['waiting', 'preparing', 'testing'];

  static open(
    spaceId: string,
    workspaceId: string,
    plan: CheckPlan,
    baseline: boolean,
    now: Date,
  ): Check {
    return new Check(
      {
        id: Check.newId(),
        space_id: spaceId,
        hub_id: plan.hubId,
        workspace_id: workspaceId,
        batch_id: plan.batchId,
        baseline,
        prepare: plan.prepare,
        test: plan.test,
        state: 'waiting',
        created_at: now,
        updated_at: now,
      },
      true,
    );
  }

  static restore(row: CheckRow): Check {
    return new Check(row);
  }

  get over(): boolean {
    return !Check.OPEN.includes(this.row.state ?? 'waiting');
  }

  get hubId(): string {
    return this.row.hub_id;
  }

  get batchId(): string {
    return this.row.batch_id;
  }

  get spaceId(): string {
    return this.row.space_id;
  }

  /** 앱의 보고. 이미 끝났으면 두고 false */
  report(r: CheckReport, now: Date): boolean {
    if (this.over) return false;
    this.put('state', r.state);
    if (r.commit !== null) this.put('commit', r.commit);
    if (r.testFiles !== null) this.put('test_files', r.testFiles);
    this.put('exit_code', r.exit);
    this.put('ms', r.ms);
    this.put('tail', r.tail ?? '');
    this.put('error', r.error);
    this.put('updated_at', now);
    return true;
  }

  /** 돌리지 못하고 끝낸다 */
  broken(error: string, now: Date): void {
    if (this.over) return;
    this.put('state', 'broken');
    this.put('error', error);
    this.put('updated_at', now);
  }

  stop(now: Date): void {
    if (this.over) return;
    this.put('state', 'stopped');
    this.put('updated_at', now);
  }

  /** 후보들이 다 끝났고 실패한 것이 있으면, 시작한 상태에서도 돌려 볼 계획. 멈춘 것이 있으면 하지 않는다 */
  static baselineOf(batch: readonly Check[]): CheckPlan | null {
    const rows = batch.map((c) => c.row);
    const first = rows[0];
    if (!first || rows.some((r) => r.baseline || r.state === 'stopped')) return null;
    if (batch.some((c) => !c.over) || !rows.some((r) => r.state === 'failed')) return null;
    const { hub_id: hubId, batch_id: batchId, prepare = '', test } = first;
    return { hubId, batchId, prepare, test };
  }

  /** 앱에 보내는 workspace.check의 data */
  message(): Record<string, unknown> {
    const { id, workspace_id: workspaceId, prepare, test } = this.row;
    return {
      checkId: id,
      workspaceId,
      prepare: CommandLine.argv(prepare ?? ''),
      test: CommandLine.argv(test) ?? [],
    };
  }
}
