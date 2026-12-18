import { BaseEntity, RuleViolation, TableEntity, ValueList } from '../../platform';
import {
  COMMAND_HAND,
  COMMAND_SYSTEM,
  type CommandNew,
  type CommandRevisionBy,
  type CommandRevisionNew,
  type CommandRow,
} from '../hub.tables';
import seed from './command-seed.json';
import { type CommandParam, CommandTemplate } from './command-template.policy';

/** 명령 하나의 겉 (이름 빼고): 저장 도구 · 큐의 답 · 첫 책이 같은 모양으로 넘긴다 */
export interface CommandBody {
  readonly summary: string;
  readonly params: readonly CommandParam[];
  readonly hands: readonly string[];
  readonly systems: readonly string[];
  /** hub_run의 script에서 goal을 뺀 것 (모양은 Input이 ScriptPlanInput으로 이미 봤다) */
  readonly template: Readonly<Record<string, unknown>>;
}

/** 첫 책의 명령 하나 (command-seed.json) */
type SeedCommand = CommandBody & { readonly name: string };

// 명령 책의 명령 하나 (hub.commands + hub.command_revisions, T8 2026-12-18, docs/허브.md 5e장).
// 명령은 Moda가 부르는 도구다: 이름 붙은 스크립트 틀 하나이고, 결과물을 만드는 일은 Moda가 계획을 세우고 여럿을 이어 부른다.
// 첫 책(command-seed.json)의 명령은 처음 쓰이거나 고쳐질 때 줄이 생긴다 (판 1 = 첫 책).
// 판은 추가만 하고, 새 판은 끝까지 해낸 스크립트가 근거여야 한다(서비스가 본다).
// 사람이 끈 명령(disabled)은 Moda · 큐가 고치지 못하고, 사람이 고른 판(pinned)은 새 판을 쌓기만 하고 옮기지 않는다 (원칙 3)
export class Command extends TableEntity<CommandRow, CommandNew> {
  static readonly SEED: readonly SeedCommand[] = seed as unknown as SeedCommand[];
  /** 공간마다 명령 수 */
  static readonly MAX = 300;
  /** 명령마다 하루에 쌓는 새 판 (Moda · 큐) */
  static readonly REVISIONS_PER_DAY = 5;
  /** 최근 다섯 번 가운데 이만큼 실패하면 빠른 고르기에서 빠진다 (새 판이 해내면 다시) */
  static readonly SHAKY_FAILS = 3;
  private static readonly NAME = /^[a-z][a-z0-9_]{1,39}$/;
  private readonly drafts: CommandRevisionNew[] = [];

  static open(
    spaceId: string,
    name: string,
    body: CommandBody,
    by: CommandRevisionBy,
    fromScriptId: string | null,
    note: string,
    now: Date,
  ): Command {
    if (!Command.NAME.test(name))
      throw new RuleViolation('명령 이름은 영어 소문자 · 숫자 · _ 2~40자예요');
    const command = new Command(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        name,
        summary: body.summary,
        params: body.params,
        hands: Command.hands(body.hands),
        systems: Command.systems(body.systems),
        revision: 1,
        uses: 0,
        fails: 0,
        recent: '',
        created_by: by,
        created_at: now,
        updated_at: now,
      },
      true,
    );
    command.draft(1, body, by, fromScriptId, note, now);
    return command;
  }

  /** 첫 책의 명령이 처음 쓰이거나 고쳐질 때 */
  static fromSeed(spaceId: string, name: string, now: Date): Command {
    const found = Command.seedOf(name);
    if (!found) throw new RuleViolation(`첫 책에 없는 명령이에요: ${name}`);
    return Command.open(spaceId, name, found, 'seed', null, '첫 책', now);
  }

  static seedOf(name: string): SeedCommand | null {
    return Command.SEED.find((c) => c.name === name) ?? null;
  }

  static restore(row: CommandRow): Command {
    return new Command(row);
  }

  get name(): string {
    return this.row.name;
  }

  get spaceId(): string {
    return this.row.space_id;
  }

  get revision(): number {
    return this.row.revision;
  }

  /**
   * 새 판을 쌓는다. 사람이 고친 것이면 그 판을 고른 것(pinned)으로, Moda · 큐는 고른 판이 없을 때만 옮긴다.
   * 쌓기만 했으면 false (사람이 웹에서 고를 수 있는 제안으로 남는다)
   */
  revise(
    body: CommandBody,
    by: CommandRevisionBy,
    fromScriptId: string | null,
    note: string,
    last: number,
    today: number,
    now: Date,
  ): boolean {
    if (by !== 'human' && this.row.disabled)
      throw new RuleViolation('사람이 끈 명령은 고치지 못해요').because('disabled');
    if (by !== 'human' && today >= Command.REVISIONS_PER_DAY)
      throw new RuleViolation(`명령마다 하루 ${Command.REVISIONS_PER_DAY}판까지예요`).because(
        'revision_limit',
      );
    const next = last + 1;
    this.draft(next, body, by, fromScriptId, note, now);
    const moves = by === 'human' || !this.row.pinned;
    if (moves) {
      this.put('summary', body.summary);
      this.put('params', body.params);
      this.put('hands', Command.hands(body.hands));
      this.put('systems', Command.systems(body.systems));
      this.put('revision', next);
      this.put('recent', '');
      if (by === 'human') this.put('pinned', true);
    }
    this.put('updated_at', now);
    return moves;
  }

  /** 끝난 스크립트 하나를 센다 (지금 판으로 돈 것만 최근 다섯에 넣는다) */
  count(ok: boolean, revision: number, now: Date): void {
    this.put('uses', this.row.uses + 1);
    if (!ok) this.put('fails', this.row.fails + 1);
    if (revision === this.row.revision)
      this.put('recent', `${this.row.recent}${ok ? 'o' : 'x'}`.slice(-5));
    this.put('updated_at', now);
  }

  /** 사람이 고른 판으로 (있는 판인지는 서비스가 본다). 고른 뒤에는 큐가 옮기지 않는다 */
  pick(revision: number, now: Date): void {
    if (revision === this.row.revision && this.row.pinned) return;
    this.put('revision', revision);
    this.put('pinned', true);
    this.put('recent', '');
    this.put('updated_at', now);
  }

  /** 사람이 고른 판을 풀어 다시 큐 · Moda가 옮기게 */
  unpin(now: Date): void {
    this.put('pinned', false);
    this.put('updated_at', now);
  }

  /** 사람이 끄고 켠다 (지우기는 없다) */
  turn(on: boolean, now: Date): void {
    this.put('disabled', !on);
    this.put('updated_at', now);
  }

  /** 저장소가 꺼내 간다 */
  pullRevisions(): CommandRevisionNew[] {
    return this.drafts.splice(0);
  }

  /** 최근이 흔들리는가 (빠른 고르기에서 빠진다) */
  static shaky(recent: string): boolean {
    return [...recent].filter((c) => c === 'x').length >= Command.SHAKY_FAILS;
  }

  private draft(
    revision: number,
    body: CommandBody,
    by: CommandRevisionBy,
    fromScriptId: string | null,
    note: string,
    now: Date,
  ): void {
    CommandTemplate.check(body.template, body.params);
    this.drafts.push({
      command_id: this.id,
      revision,
      template: body.template,
      from_script_id: fromScriptId,
      by,
      note: note.slice(0, 500),
      created_at: now,
    });
  }

  private static hands(hands: readonly string[]): CommandRow['hands'] {
    if (hands.length === 0) throw new RuleViolation('손을 하나 이상 골라야 해요');
    return hands.map((h) => (ValueList.has(COMMAND_HAND, h) ? h : Command.unknown('손', h)));
  }

  private static systems(systems: readonly string[]): CommandRow['systems'] {
    return systems.map((s) => (ValueList.has(COMMAND_SYSTEM, s) ? s : Command.unknown('OS', s)));
  }

  private static unknown(what: string, value: string): never {
    throw new RuleViolation(`모르는 ${what}이에요: ${value}`);
  }
}
