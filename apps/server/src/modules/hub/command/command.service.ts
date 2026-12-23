import { Injectable } from '@nestjs/common';
import {
  Actor,
  Database,
  EntityService,
  Forbidden,
  InvalidRequest,
  NotFound,
  RuleViolation,
  type Sql,
} from '../../platform';
import { HubRepository } from '../computer/hub.repository';
import type { CommandRevisionBy } from '../hub.tables';
import { HubLinks } from '../link/hub-links';
import { ScriptQuery } from '../script/script.query';
import { Command, type CommandBody } from './command';
import type { CommandSaveInput, CommandStateInput } from './command.input';
import { CommandQuery } from './command.query';
import { CommandRepository } from './command.repository';
import {
  CommandSavedView,
  CommandTidyAnswerView,
  type CommandTidyView,
  type CommandView,
} from './command.view';
import { CommandFeedback } from './command-feedback';
import { CommandFeedbackRepository } from './command-feedback.repository';
import type { CommandTakeInput, CommandTidyAnswerInput } from './command-tidy.input';

// 명령 책 쓰기 (T8 2026-12-18, docs/허브.md 5e장). Moda(작업 토큰)가 hub_command_save로 새 명령 · 새 판을 남긴다.
// 새 판은 끝까지 해낸 스크립트가 근거여야 한다 (ScriptQuery.doneOf). 사람의 끄기 · 판 고르기는 웹 (관리자만)
@Injectable()
export class CommandService extends EntityService<Command> {
  constructor(
    db: Database,
    private readonly commands: CommandQuery,
    private readonly scripts: ScriptQuery,
    private readonly links: HubLinks,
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
    await this.pushBooks(actor);
    return new CommandSavedView(
      await this.commands.viewOf(actor, input.name),
      saved.revision,
      saved.adopted,
    );
  }

  /**
   * 허브의 스크립트가 끝났다 (이벤트 hub.script.ended, 처리기가 부른다. 두 번 불려도 하나).
   * 명령으로 돈 것은 세고(used · failed), 명령 없이 해낸 것은 큐에 넣는다 (recovered · new_success). 멈춘 것은 보지 않는다
   */
  async noteEnd(
    spaceId: string,
    end: {
      scriptId: string;
      hubId: string;
      status: string;
      taskId: string | null;
      command: string | null;
      revision: number | null;
    },
  ): Promise<void> {
    if (end.status !== 'done' && end.status !== 'failed') return;
    const ok = end.status === 'done';
    if (end.command === null && !ok) return;
    await this.transaction(async (tx) => {
      const feedback = new CommandFeedbackRepository(tx);
      if (await feedback.hasScript(end.scriptId)) return;
      // 정리는 관리자의 구독으로 한다: 팀원의 컴퓨터에서 한 일은 세지도 세우지도 않는다 (O5a)
      if ((await new HubRepository(tx).load(spaceId, end.hubId)).ownerId !== null) return;
      // 남이 허락받아 시킨 것도 (O5b): 관리자의 컴퓨터에서 돌았어도 팀원의 일이다
      if (await feedback.byGuest(end.scriptId)) return;
      if (end.command === null && (await feedback.byScreen(end.scriptId))) return;
      const now = new Date();
      const since = new Date(now.getTime() - CommandFeedback.RECOVER_MS);
      const failed =
        end.command === null && end.taskId !== null
          ? await feedback.failedIn(spaceId, end.taskId, since)
          : null;
      const name = end.command ?? failed?.name ?? null;
      const command =
        name === null ? null : await this.materialize(this.store(tx), spaceId, name, now);
      if (end.command !== null) {
        if (!command) return;
        command.count(ok, end.revision ?? 0, now);
        await this.store(tx).save(command);
      }
      const kind =
        end.command !== null ? (ok ? 'used' : 'failed') : command ? 'recovered' : 'new_success';
      const revision = end.revision ?? failed?.revision ?? command?.revision ?? 1;
      await feedback.save(
        CommandFeedback.note(
          spaceId,
          end.hubId,
          end.scriptId,
          kind,
          command ? { id: command.id, revision } : null,
          now,
        ),
      );
    });
  }

  /** 이름의 명령 (첫 책의 것이면 줄을 만든다). 없으면 null */
  private async materialize(
    commands: CommandRepository,
    spaceId: string,
    name: string,
    now: Date,
  ): Promise<Command | null> {
    const found = await commands.lockName(spaceId, name);
    if (found || !Command.seedOf(name)) return found;
    const made = Command.fromSeed(spaceId, name, now);
    await commands.save(made);
    return made;
  }

  /** 서버 러너가 큐에서 하나를 꺼낸다 (공간마다 하나씩, 쌓이고 1분 뒤). 없으면 item null */
  async take(actor: Actor, _input: CommandTakeInput): Promise<CommandTidyView> {
    CommandService.assertServer(actor);
    const spaceId = actor.requireSpace();
    const taken = await this.transaction(async (tx) => {
      const feedback = new CommandFeedbackRepository(tx);
      const now = new Date();
      for (const old of await feedback.stale(
        spaceId,
        new Date(now.getTime() - CommandFeedback.STALE_MS),
      )) {
        old.requeue();
        await feedback.save(old);
      }
      const next = await feedback.next(
        spaceId,
        new Date(now.getTime() - CommandFeedback.SETTLE_MS),
      );
      if (!next) return null;
      next.take(now);
      await feedback.save(next);
      return next.id;
    });
    return this.commands.tidyOf(actor, taken);
  }

  /**
   * 꺼낸 것의 답 (모델의 글 그대로). save면 명령 규칙대로 새 명령 · 새 판을 남기고(by moda),
   * 모양이 틀리거나 규칙에 막히면 그 까닭으로 skipped. 근거는 꺼낸 스크립트다
   */
  async tidyAnswer(actor: Actor, input: CommandTidyAnswerInput): Promise<CommandTidyAnswerView> {
    CommandService.assertServer(actor);
    const spaceId = actor.requireSpace();
    const answered = await this.transaction(async (tx) => {
      const feedback = new CommandFeedbackRepository(tx);
      const item = await feedback.lock(spaceId, input.id);
      const now = new Date();
      let decided: ReturnType<CommandTidyAnswerInput['decide']>;
      try {
        decided = input.decide(item.scriptId);
      } catch (error) {
        if (!(error instanceof InvalidRequest)) throw error;
        return CommandService.skip(feedback, item, `답의 모양이 틀림: ${error.message}`, now);
      }
      if (!decided.save) return CommandService.skip(feedback, item, decided.note, now);
      const save = decided.save;
      try {
        const written = await CommandService.write(
          this.store(tx),
          spaceId,
          save.name,
          save.body,
          'moda',
          item.scriptId,
          save.note,
          now,
        );
        item.kept(written.command.id, written.revision, decided.note, now);
        await feedback.save(item);
        return new CommandTidyAnswerView('done', decided.note, {
          name: save.name,
          revision: written.revision,
        });
      } catch (error) {
        if (!(error instanceof RuleViolation)) throw error;
        return CommandService.skip(feedback, item, `규칙에 막힘: ${error.message}`, now);
      }
    });
    if (answered.state === 'done') await this.pushBooks(actor);
    return answered;
  }

  /** 사람(관리자)의 끄기 · 켜기 · 판 고르기 · 고른 판 풀기. 지우기는 없다 (원칙 2). 바뀌면 허브의 책을 다시 보낸다 */
  async setState(actor: Actor, input: CommandStateInput): Promise<CommandView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    await this.transaction(async (tx) => {
      const store = this.store(tx);
      const now = new Date();
      const command = await this.materialize(store, spaceId, input.name, now);
      if (!command) throw new NotFound(`없는 명령이에요: ${input.name}`);
      if (input.on !== null) command.turn(input.on, now);
      if (input.pick === null) command.unpin(now);
      else if (input.pick !== undefined) {
        if (!(await store.hasRevision(command.id, input.pick)))
          throw new NotFound(`없는 판이에요: ${input.pick}`);
        command.pick(input.pick, now);
      }
      await store.save(command);
    });
    await this.pushBooks(actor);
    return this.commands.viewOf(actor, input.name);
  }

  /** 책이 바뀌었다: 연결된 허브마다 그 허브의 책을 다시 보낸다 (트랜잭션 밖, 이 서버 프로세스의 연결만, T8c) */
  private async pushBooks(actor: Actor): Promise<void> {
    for (const [hubId, book] of await this.commands.hubBooks(actor))
      if (this.links.online(hubId)) this.links.send(hubId, 'commands', book.toJSON());
  }

  private static async skip(
    feedback: CommandFeedbackRepository,
    item: CommandFeedback,
    note: string,
    now: Date,
  ): Promise<CommandTidyAnswerView> {
    item.skipped(note, now);
    await feedback.save(item);
    return new CommandTidyAnswerView('skipped', note.slice(0, 500), null);
  }

  private static assertServer(actor: Actor): void {
    if (!actor.onServer()) throw new Forbidden('server', '서버 러너만 할 수 있어요');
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
