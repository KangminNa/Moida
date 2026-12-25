import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  Actor,
  BaseQuery,
  ChatTargets,
  Database,
  Forbidden,
  NotFound,
  RuleViolation,
} from '../../platform';
import type {
  CommandFeedbackRow,
  CommandRevisionRow,
  CommandRow,
  HubRow,
  ScriptEventRow,
  ScriptRow,
} from '../hub.tables';
import { Command } from './command';
import type { CommandFindInput } from './command.input';
import {
  CommandBookView,
  CommandHubBookView,
  type CommandLine,
  type CommandQueueLine,
  CommandQueueView,
  CommandRevisionsView,
  CommandTidyView,
  CommandView,
} from './command.view';
import type { CommandParam } from './command-template.policy';

// 명령 책 읽기 (T8 2026-12-18). 줄이 있는 명령에 아직 쓰이지 않은 첫 책(command-seed.json)을 더한다.
// Moda(작업 토큰)와 관리자는 공간의 책을, 허브에는 그 허브의 손 · OS에 맞는 것만 (HubBook)
@Injectable()
export class CommandQuery extends BaseQuery {
  constructor(
    db: Database,
    private readonly targets: ChatTargets,
  ) {
    super(db);
  }

  /** 공간의 책. Moda에게는 끈 명령을 빼고, name을 주면 그 하나를 틀까지 */
  async book(actor: Actor, input: CommandFindInput): Promise<CommandBookView> {
    if (!actor.can(Actor.AGENT)) actor.assertOwner();
    const lines = await this.linesOf(actor.requireSpace(), input.name ?? undefined);
    if (input.name !== null && lines.length === 0)
      throw new NotFound(`없는 명령이에요: ${input.name}`);
    const words = (input.query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
    const found = lines.filter(
      (l) =>
        (actor.kind === 'owner' || !l.disabled) &&
        (input.hand === null || l.hands.includes(input.hand as never)) &&
        words.every((w) => `${l.name} ${l.summary}`.toLowerCase().includes(w)),
    );
    return new CommandBookView(found, input.name !== null, await this.osOf(actor));
  }

  /** 대화가 고른 컴퓨터의 OS: 앱 이름이 OS마다 달라, 부르는 쪽이 값을 고를 때 본다 */
  private async osOf(actor: Actor): Promise<HubRow['os'] | null> {
    const hubId = (await this.targets.of(actor))?.hubId ?? null;
    if (hubId === null) return null;
    const [hub] = await this.sql<Pick<HubRow, 'os'>[]>`
      SELECT os FROM hub.hubs WHERE id = ${hubId} AND space_id = ${actor.requireSpace()}`;
    return hub?.os ?? null;
  }

  /** 명령 하나 (틀까지, 저장 뒤 돌려줄 때) */
  async viewOf(actor: Actor, name: string): Promise<CommandView> {
    const [line] = await this.linesOf(actor.requireSpace(), name);
    if (!line) throw new NotFound(`없는 명령이에요: ${name}`);
    return new CommandView(line, true);
  }

  /** 부를 명령의 지금 판 (ScriptService.runCommand). 끈 명령은 disabled */
  async runnable(
    actor: Actor,
    name: string,
  ): Promise<{
    name: string;
    revision: number;
    template: unknown;
    params: readonly CommandParam[];
  }> {
    actor.assertCan(Actor.AGENT);
    const line = (await this.linesOf(actor.requireSpace(), name))[0];
    if (!line) throw new NotFound(`없는 명령이에요: ${name}. hub_commands로 찾아요`);
    if (line.disabled) throw new RuleViolation('사람이 끈 명령이에요').because('disabled');
    return {
      name: line.name,
      revision: line.revision,
      template: line.template,
      params: line.params as CommandParam[],
    };
  }

  /** 명령 하나의 판들 (관리자 화면). 아직 쓰이지 않은 첫 책의 명령은 판 줄이 없다 (지금 틀만) */
  async revisions(actor: Actor, name: string): Promise<CommandRevisionsView> {
    actor.assertOwner();
    const [line] = await this.linesOf(actor.requireSpace(), name);
    if (!line) throw new NotFound(`없는 명령이에요: ${name}`);
    const revisions =
      line.id === ''
        ? []
        : await this.sql<CommandRevisionRow[]>`
          SELECT * FROM hub.command_revisions WHERE command_id = ${line.id} ORDER BY revision DESC`;
    return new CommandRevisionsView(new CommandView(line, true), revisions);
  }

  /** 정리 큐의 최근 50개 (관리자 화면: 기다리는 것 · 처리한 것 · 넘긴 까닭) */
  async queue(actor: Actor): Promise<CommandQueueView> {
    actor.assertOwner();
    const rows = await this.sql<CommandQueueLine[]>`
      SELECT f.*, c.name AS command_name FROM hub.command_feedback f
      LEFT JOIN hub.commands c ON c.id = f.command_id
      WHERE f.space_id = ${actor.requireSpace()} AND f.kind IN ('recovered', 'new_success')
      ORDER BY f.created_at DESC LIMIT 50`;
    return new CommandQueueView(rows);
  }

  /** 꺼낸 피드백 하나를 모델에 줄 모양으로 (스크립트 계획 · 마지막 사건 30개 · 실패한 명령 · 책의 이름들) */
  async tidyOf(actor: Actor, feedbackId: string | null): Promise<CommandTidyView> {
    const spaceId = actor.requireSpace();
    const [item] =
      feedbackId === null
        ? []
        : await this.sql<CommandFeedbackRow[]>`
          SELECT * FROM hub.command_feedback WHERE id = ${feedbackId} AND space_id = ${spaceId}`;
    if (!item) return new CommandTidyView(null, null, [], null, []);
    const [script] = await this.sql<ScriptRow[]>`
      SELECT * FROM hub.scripts WHERE id = ${item.script_id} AND space_id = ${spaceId}`;
    const events = await this.sql<ScriptEventRow[]>`
      SELECT * FROM (SELECT * FROM hub.script_events WHERE script_id = ${item.script_id}
        ORDER BY seq DESC LIMIT 30) e ORDER BY seq`;
    const lines = await this.linesOf(spaceId);
    const failed = lines.find((l) => l.id !== '' && l.id === item.command_id);
    return new CommandTidyView(
      item,
      script ?? null,
      events,
      failed ? new CommandView(failed, true) : null,
      lines.filter((l) => !l.disabled).map((l) => ({ name: l.name, summary: l.summary })),
    );
  }

  /**
   * 허브에 내려보낼 책 (T8c): 끄지 않은 명령 가운데 그 허브의 손 · OS에 맞는 것. 판(version)은 내용의 해시라
   * 허브가 hello에 실은 판과 같으면 보내지 않는다. 허브 앱은 자기 허브만
   */
  async hubBook(actor: Actor, hubId: string): Promise<CommandHubBookView> {
    const spaceId = actor.requireSpace();
    const [hub] = await this.sql<HubRow[]>`
      SELECT * FROM hub.hubs WHERE id = ${hubId} AND space_id = ${spaceId}`;
    if (!hub) throw new NotFound('허브를 찾을 수 없어요');
    const own = actor.kind === 'device' && actor.can(Actor.HUB) && hub.device_id === actor.id;
    if (!own && !actor.can(Actor.AGENT) && !actor.onServer()) throw new Forbidden(Actor.AGENT);
    return CommandQuery.bookFor(hub, await this.linesOf(spaceId));
  }

  /** 공간의 허브마다의 책 (명령이 바뀐 뒤 연결된 허브에 다시 보낼 때) */
  async hubBooks(actor: Actor): Promise<Map<string, CommandHubBookView>> {
    if (!actor.onServer()) actor.assertCan(Actor.AGENT);
    const spaceId = actor.requireSpace();
    const hubs = await this.sql<HubRow[]>`SELECT * FROM hub.hubs WHERE space_id = ${spaceId}`;
    if (hubs.length === 0) return new Map();
    const lines = await this.linesOf(spaceId);
    return new Map(hubs.map((h) => [h.id, CommandQuery.bookFor(h, lines)]));
  }

  private static bookFor(hub: HubRow, lines: readonly CommandLine[]): CommandHubBookView {
    const fit = lines.filter(
      (l) =>
        !l.disabled &&
        l.hands.every((h) => (hub.hands as readonly string[]).includes(h)) &&
        (l.systems.length === 0 || (l.systems as readonly string[]).includes(hub.os)),
    );
    const version = createHash('sha256')
      .update(JSON.stringify(fit.map((l) => [l.name, l.revision, l.summary, l.params, l.template])))
      .digest('hex')
      .slice(0, 16);
    return new CommandHubBookView(version, fit);
  }

  /** 줄이 있는 명령(지금 판의 틀과 함께)과 아직 줄이 없는 첫 책. 이름 차례 */
  protected async linesOf(spaceId: string, name?: string): Promise<CommandLine[]> {
    const rows = await this.sql<CommandLine[]>`
      SELECT c.*, r.template FROM hub.commands c
      JOIN hub.command_revisions r ON r.command_id = c.id AND r.revision = c.revision
      WHERE c.space_id = ${spaceId} ${name === undefined ? this.sql`` : this.sql`AND c.name = ${name}`}`;
    const have = new Set(rows.map((r) => r.name));
    const seeds = Command.SEED.filter(
      (s) => !have.has(s.name) && (name === undefined || s.name === name),
    );
    const now = new Date(0);
    const seedLines: CommandLine[] = seeds.map((s) => ({
      id: '',
      space_id: spaceId,
      name: s.name,
      summary: s.summary,
      params: s.params,
      hands: s.hands as CommandRow['hands'],
      systems: s.systems as CommandRow['systems'],
      revision: 1,
      disabled: false,
      pinned: false,
      created_by: 'seed',
      uses: 0,
      fails: 0,
      recent: '',
      created_at: now,
      updated_at: now,
      version: 0,
      template: s.template,
    }));
    return [...rows, ...seedLines].sort((a, b) => a.name.localeCompare(b.name));
  }
}
