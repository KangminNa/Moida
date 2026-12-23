import { ChangeSignal, TableRepository } from '../../platform';
import { checkCommands } from '../hub.schema';
import type { CheckCommandRow } from '../hub.tables';
import { CheckCommand } from './check-command';

// hub.check_commands ↔ CheckCommand
export class CheckCommandRepository extends TableRepository<CheckCommandRow, CheckCommand> {
  protected readonly table = checkCommands;
  protected readonly noun = '테스트 명령';

  protected toEntity(row: CheckCommandRow): CheckCommand {
    return CheckCommand.restore(row);
  }

  lockSource(spaceId: string, hubId: string, source: string): Promise<CheckCommand | null> {
    return this.findOne({ space_id: spaceId, hub_id: hubId, source }, { lock: true });
  }

  protected override async saveParts(command: CheckCommand): Promise<void> {
    const { spaceId, hubId } = command;
    await ChangeSignal.send(this.sql, [new ChangeSignal(spaceId, 'hub.check', hubId)]);
  }
}
