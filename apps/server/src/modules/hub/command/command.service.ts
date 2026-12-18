import { Injectable } from '@nestjs/common';
import { Actor, Database, EntityService, RuleViolation, type Sql } from '../../platform';
import type { CommandRevisionBy } from '../hub.tables';
import { ScriptQuery } from '../script/script.query';
import { Command, type CommandBody } from './command';
import type { CommandSaveInput } from './command.input';
import { CommandQuery } from './command.query';
import { CommandRepository } from './command.repository';
import { CommandSavedView } from './command.view';

// 명령 책 쓰기 (T8 2026-12-18, docs/허브.md 5e장). Moda(작업 토큰)가 hub_command_save로 새 명령 · 새 판을 남긴다.
// 새 판은 끝까지 해낸 스크립트가 근거여야 한다 (ScriptQuery.doneOf). 사람의 끄기 · 판 고르기는 웹 (관리자만)
@Injectable()
export class CommandService extends EntityService<Command> {
  constructor(
    db: Database,
    private readonly commands: CommandQuery,
    private readonly scripts: ScriptQuery,
  ) {
    super(db);
  }

  protected store(tx: Sql): CommandRepository {
    return new CommandRepository(tx);
  }

  /** Moda가 새 명령 · 새 판을 남긴다. 사람이 고른 판이 있으면 쌓기만 (adopted=false) */
  async save(actor: Actor, input: CommandSaveInput): Promise<CommandSavedView> {
    actor.assertCan(Actor.AGENT);
    await this.scripts.doneOf(actor, input.fromScriptId);
    const saved = await this.transaction((tx) =>
      CommandService.write(
        this.store(tx),
        actor.requireSpace(),
        input.name,
        input.body,
        'moda',
        input.fromScriptId,
        input.note,
        new Date(),
      ),
    );
    return new CommandSavedView(
      await this.commands.viewOf(actor, input.name),
      saved.revision,
      saved.adopted,
    );
  }

  /** 명령을 만들거나 새 판을 쌓는다 (Moda · 큐가 같은 규칙으로). 첫 책의 명령은 판 1을 먼저 만든다 */
  static async write(
    commands: CommandRepository,
    spaceId: string,
    name: string,
    body: CommandBody,
    by: CommandRevisionBy,
    fromScriptId: string | null,
    note: string,
    now: Date,
  ): Promise<{ command: Command; revision: number; adopted: boolean }> {
    let command = await commands.lockName(spaceId, name);
    if (!command && !Command.seedOf(name)) {
      if ((await commands.countOf(spaceId)) >= Command.MAX)
        throw new RuleViolation(`명령은 ${Command.MAX}개까지예요`).because('command_limit');
      const opened = Command.open(spaceId, name, body, by, fromScriptId, note, now);
      await commands.save(opened);
      return { command: opened, revision: 1, adopted: true };
    }
    if (!command) {
      command = Command.fromSeed(spaceId, name, now);
      await commands.save(command);
    }
    const day = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const { last, today } = await commands.revisionsOf(command.id, day);
    const adopted = command.revise(body, by, fromScriptId, note, last, today, now);
    await commands.save(command);
    return { command, revision: last + 1, adopted };
  }
}
