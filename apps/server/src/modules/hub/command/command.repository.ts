import { ChangeSignal, TableRepository } from '../../platform';
import { commands } from '../hub.schema';
import type { CommandRow } from '../hub.tables';
import { Command } from './command';

// hub.commands ↔ Command. 판(hub.command_revisions)은 명령과 함께 저장한다 (추가만)
export class CommandRepository extends TableRepository<CommandRow, Command> {
  /** 웹에 알리는 변경 신호 (명령 화면이 다시 읽는다) */
  static readonly SIGNAL = 'hub.command';
  protected readonly table = commands;
  protected readonly noun = '명령';

  protected toEntity(row: CommandRow): Command {
    return Command.restore(row);
  }

  /** 이름으로 잠근다. 줄이 없으면 null (첫 책의 명령이면 서비스가 만든다) */
  async lockName(spaceId: string, name: string): Promise<Command | null> {
    return this.findOne({ space_id: spaceId, name }, { lock: true });
  }

  /** 마지막 판 번호와 오늘 Moda · 큐가 쌓은 판 수 */
  async revisionsOf(commandId: string, since: Date): Promise<{ last: number; today: number }> {
    const [row] = await this.sql<{ last: number; today: number }[]>`
      SELECT coalesce(max(revision), 0)::int AS last,
        count(*) FILTER (WHERE created_at >= ${since} AND by <> 'human')::int AS today
      FROM hub.command_revisions WHERE command_id = ${commandId}`;
    return row ?? { last: 0, today: 0 };
  }

  /** 그 판이 있는가 (사람이 고를 때) */
  async hasRevision(commandId: string, revision: number): Promise<boolean> {
    const [row] = await this.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM hub.command_revisions
      WHERE command_id = ${commandId} AND revision = ${revision}`;
    return (row?.n ?? 0) > 0;
  }

  /** 공간의 명령 수 (줄이 있는 것) */
  async countOf(spaceId: string): Promise<number> {
    const [row] = await this.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM hub.commands WHERE space_id = ${spaceId}`;
    return row?.n ?? 0;
  }

  protected override async saveParts(command: Command): Promise<void> {
    for (const r of command.pullRevisions())
      await this.sql`
        INSERT INTO hub.command_revisions (command_id, revision, template, from_script_id, by, note, created_at)
        VALUES (${r.command_id}, ${r.revision}, ${this.sql.json(r.template as never)},
          ${r.from_script_id ?? null}, ${r.by}, ${r.note ?? ''}, ${r.created_at ?? new Date()})`;
    await ChangeSignal.send(this.sql, [
      new ChangeSignal(command.spaceId, CommandRepository.SIGNAL, command.id),
    ]);
  }
}
