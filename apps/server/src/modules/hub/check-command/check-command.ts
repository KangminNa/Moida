import { Conflict, type HubFolder, HubFolders, RuleViolation, TableEntity } from '../../platform';
import type { CheckCommandNew, CheckCommandRow } from '../hub.tables';
import { CommandLine } from './command-line.policy';

/** 권한 한 줄에서 보는 칸 */
type GrantLine = Pick<HubFolder, 'mode'> & {
  readonly hand: string;
  readonly target: string;
  readonly local_off_at: Date | null;
};

// 폴더마다 사람이 정한 준비 · 테스트 명령 (hub.check_commands, O4c 2026-12-23, docs/허브.md 5u). AI는 바꾸지 못한다
export class CheckCommand extends TableEntity<CheckCommandRow, CheckCommandNew> {
  static open(spaceId: string, hubId: string, source: string, now: Date): CheckCommand {
    const row = { id: CheckCommand.newId(), space_id: spaceId, hub_id: hubId, source };
    const blank = { prepare: '', test: '', created_at: now, updated_at: now };
    return new CheckCommand({ ...row, ...blank }, true);
  }

  static restore(row: CheckCommandRow): CheckCommand {
    return new CheckCommand(row);
  }

  /** 그 폴더에 파일 쓰기와 셸 쓰기를 모두 주었는가. 없으면 422 shell_not_granted */
  static assertGranted(grants: readonly GrantLine[], source: string): void {
    if (!CheckCommand.granted(grants, source))
      throw new RuleViolation(
        '이 폴더에 파일 쓰기와 셸 쓰기 권한이 있어야 테스트를 돌려요. 컴퓨터 화면의 권한에서 주세요',
      ).because('shell_not_granted');
  }

  static granted(grants: readonly GrantLine[], source: string): boolean {
    return ['files', 'shell'].every((hand) => {
      const mine = grants.filter((g) => g.hand === hand && g.local_off_at === null);
      const folders = mine.map((g) => ({ path: g.target, mode: g.mode }));
      return HubFolders.modeOf(folders, source) === 'write';
    });
  }

  get spaceId(): string {
    return this.row.space_id;
  }

  get hubId(): string {
    return this.row.hub_id;
  }

  /** 본 버전이 다르면 409. 아직 없던 것이면 0 */
  assertSeen(version: number): void {
    if ((this.isNew ? 0 : this.version) !== version)
      throw new Conflict('그사이 명령이 바뀌었어요. 지금 명령을 보고 다시 저장해 주세요');
  }

  write(prepare: string, test: string, now: Date): void {
    const [first, main] = [prepare.trim(), test.trim()];
    if (CommandLine.argv(first) !== null && CommandLine.argv(main) === null)
      throw new RuleViolation('테스트 명령도 적어 주세요').because('command_not_allowed');
    CommandLine.argv(main);
    this.put('prepare', first);
    this.put('test', main);
    this.put('updated_at', now);
  }
}
