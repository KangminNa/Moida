import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseService,
  Database,
  DomainEvent,
  Forbidden,
  FunctionActor,
  Lookups,
  MemberActor,
  NotFound,
  Outbox,
  RuleViolation,
  SettingActor,
  type SettingChangeInput,
  SettingOutcome,
  type SettingShape,
  type Sql,
  SystemActor,
} from '../../platform';
import type { MemberPlace } from '../member/member.input';
import { MemberRepository } from '../member/member.repository';
import {
  type AdminRowInput,
  AdminRowsInput,
  type DataEditInput,
  type DataRowInput,
  type DataWriteInput,
  type TablesShownInput,
} from './app-data.input';
import { AppRowsAddedView, AppRowView } from './app-data.view';
import { AppFileRepository } from './app-file.repository';
import { AppTable } from './app-table';
import { AppTableMarkRepository, AppTableRepository } from './app-table.repository';
import { AppTableMark } from './app-table-mark';
import { ShownOrder } from './shown-order.policy';

// 앱 데이터 쓰기 (스토어 12.4).
// - 맞추기(apply): 보이는 버전의 선언대로 그 앱의 표를 만들고 정책을 건다 (에이전트, app.app_code.shown). 두 번 받아도 같다.
// - 회원의 쓰기: 한 트랜잭션에서 회원 행을 잠가(같은 회원의 쓰기를 줄 세운다) 차단 · 한도를 본 뒤 역할 moida_app으로 바꿔 쓴다.
//   자기 줄인지는 DB의 행 수준 보안이 본다: 남의 줄을 고치거나 지우면 바뀐 줄이 없어 404.
// - 관리자의 넣기 · 지우기는 역할을 바꾸지 않는다. 에이전트는 대화의 설정 제안(app_data)으로 올리고 승인 뒤에 들어간다 (원칙 7).
// 줄에는 엔티티가 없다 (칸을 앱이 정한다): 값은 AppTable.checked가 선언의 타입에 맞춘 것만 저장소로 간다
@Injectable()
export class AppDataService extends BaseService {
  /** 대화로 표에 줄을 넣는 제안 (get_settings의 app_data · propose_setting의 app_data, 만들기만) */
  static readonly SETTING: SettingShape = {
    setting: 'app_data',
    list: 'app_data',
    ops: ['create'],
    fields: ['app_id', 'table', 'rows'],
    target: 'id',
    versioned: false,
    grants: 'all',
  };
  private static readonly MISSING = '없는 표예요';
  /** 회원이 앱 데이터의 줄을 넣거나 고쳤다 (그 바뀜을 듣는 앱 함수가 있을 때만, docs/앱함수.md 4장) */
  static readonly CHANGED = 'community.app_data.changed';

  constructor(
    db: Database,
    private readonly lookups: Lookups,
  ) {
    super(db);
  }

  /**
   * 보이는 버전이 선언한 표에 맞춘다: 없는 표 · 칸을 더하고 규칙을 다시 걸고, 선언에서 빠진 표는 닫는다.
   * 마지막으로 맞춘 보인 순서보다 앞선 사건(늦게 온 것)은 넘긴다 (ShownOrder, 2026-11-29)
   */
  async apply(actor: Actor, spaceId: string, req: TablesShownInput): Promise<void> {
    actor.assertOwnerOrSystem();
    const now = new Date();
    await this.transaction(async (tx) => {
      const tables = new AppTableRepository(tx);
      const marks = new AppTableMarkRepository(tx);
      await tables.lockApp(req.appId);
      const mark = await marks.ofApp(req.appId);
      if (!ShownOrder.applies(mark?.order ?? null, req.order)) return;
      if (req.order !== null) {
        const reached = mark ?? AppTableMark.open(spaceId, req.appId, req.order, now);
        reached.reach(req.order, now);
        await marks.save(reached);
      }
      const known = await tables.listOf(req.appId);
      for (const [name, spec] of Object.entries(req.tables)) {
        const before = known.find((t) => t.name === name);
        const table = before ?? AppTable.open(spaceId, req.appId, name, spec, req.seq, now);
        if (before) before.declare(spec, req.seq, now);
        await tables.ensure(table);
        await tables.save(table);
      }
      for (const table of known) {
        if (table.name in req.tables) continue;
        table.close(req.seq, now);
        await tables.save(table);
      }
    });
  }

  /** 지운 앱의 표 목록과 앱 스키마(줄까지)를 지운다 (AppRemovedHandler). 앱 줄이 이미 없어서 되살릴 길이 없다 */
  async dropApp(actor: Actor, appId: string): Promise<void> {
    if (!(actor instanceof SystemActor)) throw new Forbidden('system');
    await this.transaction(async (tx) => {
      const tables = new AppTableRepository(tx);
      await tables.lockApp(appId);
      await tables.dropApp(appId);
    });
  }

  /** 회원이 줄을 만든다 (쓰기 규칙 member · owner). owner는 그 회원 */
  async insert(actor: Actor, place: MemberPlace, req: DataWriteInput): Promise<AppRowView> {
    const me = MemberActor.require(actor, place.appId);
    await this.assertApp(actor, place);
    const now = new Date();
    return this.transaction((tx) =>
      AppDataService.memberInsert(tx, place.spaceId, place.appId, me.id ?? '', req, now, true),
    );
  }

  /** 회원이 자기 줄을 고친다 (쓰기 규칙 owner). 남의 줄 · 없는 줄은 404 */
  async update(actor: Actor, place: MemberPlace, req: DataEditInput): Promise<AppRowView> {
    const me = MemberActor.require(actor, place.appId);
    await this.assertApp(actor, place);
    const now = new Date();
    return this.transaction((tx) =>
      AppDataService.memberUpdate(tx, place.spaceId, place.appId, me.id ?? '', req, now, true),
    );
  }

  /** 회원이 자기 줄을 지운다 (쓰기 규칙 owner). 차단 중이어도 자기 줄은 지울 수 있다 */
  async delete(actor: Actor, place: MemberPlace, req: DataRowInput): Promise<void> {
    const me = MemberActor.require(actor, place.appId);
    await this.assertApp(actor, place);
    await this.transaction((tx) => AppDataService.memberDelete(tx, place.appId, me.id, req));
  }

  /**
   * 앱 함수의 쓰기 (api/fn/data, docs/앱함수.md 4장). 회원이 부른 호출이면 그 회원의 쓰기와 같은 규칙 · 행 수준 보안,
   * 앱 자신(스케줄 · 이벤트 · 웹훅 · 관리자)이면 관리자의 넣기 · 지우기처럼 역할을 바꾸지 않고 그 앱의 열린 표에만 쓴다 (owner 없음).
   * 함수의 쓰기는 앱 데이터 이벤트를 남기지 않는다 (이벤트 함수가 자기를 다시 부르는 고리를 막는다)
   */
  async fnInsert(actor: Actor, req: DataWriteInput): Promise<AppRowView> {
    const fn = FunctionActor.require(actor);
    const now = new Date();
    return this.transaction(async (tx) => {
      if (fn.id !== null)
        return AppDataService.memberInsert(tx, fn.appSpaceId, fn.appId, fn.id, req, now, false);
      const tables = new AppTableRepository(tx);
      const table = await AppDataService.openTable(tables, fn.appId, req.table);
      const values = await new AppFileRepository(tx).checked(table, req.values);
      const [all] = await tables.countRows(table, null);
      if (all >= AppTable.ROWS_MAX) throw new RuleViolation('표가 가득 찼어요');
      await tables.asApp();
      return new AppRowView(await tables.insertRow(table, null, values, now), null);
    });
  }

  async fnUpdate(actor: Actor, req: DataEditInput): Promise<AppRowView> {
    const fn = FunctionActor.require(actor);
    const now = new Date();
    return this.transaction(async (tx) => {
      if (fn.id !== null)
        return AppDataService.memberUpdate(tx, fn.appSpaceId, fn.appId, fn.id, req, now, false);
      const tables = new AppTableRepository(tx);
      const table = await AppDataService.openTable(tables, fn.appId, req.table);
      const values = table.edited(await new AppFileRepository(tx).checked(table, req.values));
      await tables.asApp();
      if ((await tables.updateRow(table, req.id, values, now)) === 0)
        throw new NotFound('없는 줄이에요');
      return new AppRowView(
        (await tables.readRow(table, req.id)) ?? { id: req.id, ...values },
        null,
      );
    });
  }

  async fnDelete(actor: Actor, req: DataRowInput): Promise<void> {
    const fn = FunctionActor.require(actor);
    await this.transaction(async (tx) => {
      if (fn.id !== null) return AppDataService.memberDelete(tx, fn.appId, fn.id, req);
      const tables = new AppTableRepository(tx);
      const table = await AppDataService.openTable(tables, fn.appId, req.table);
      await tables.asApp();
      if ((await tables.deleteRow(table, req.id)) === 0) throw new NotFound('없는 줄이에요');
    });
  }

  /** 회원의 넣기: 회원 행을 잠가 차단 · 한도를 보고 역할 moida_app으로 넣는다. signal이면 듣는 함수가 있을 때 이벤트를 남긴다 */
  private static async memberInsert(
    tx: Sql,
    spaceId: string,
    appId: string,
    memberId: string,
    req: DataWriteInput,
    now: Date,
    signal: boolean,
  ): Promise<AppRowView> {
    const member = await new MemberRepository(tx).lock(appId, memberId);
    member.assertActive(now);
    const tables = new AppTableRepository(tx);
    const table = await tables.openOf(appId, req.table);
    if (!table?.memberInserts) throw new NotFound(AppDataService.MISSING);
    const values = await new AppFileRepository(tx).checked(table, req.values);
    const [all, own] = await tables.countRows(table, member.id);
    if (all >= AppTable.ROWS_MAX) throw new RuleViolation('표가 가득 찼어요');
    if (own >= AppTable.ROWS_PER_MEMBER)
      throw new RuleViolation(`한 회원은 이 표에 ${AppTable.ROWS_PER_MEMBER}줄까지 둘 수 있어요`);
    const listened = signal && (await tables.listened(appId, `${table.name}.insert`));
    await tables.asMember(member.id);
    const row = await tables.insertRow(table, member.id, values, now);
    if (listened)
      await AppDataService.announce(tables, tx, spaceId, appId, table.name, 'insert', row);
    return new AppRowView(row, member.id);
  }

  /** 회원의 고치기 (쓰기 규칙 owner, 자기 줄인지는 행 수준 보안이 본다) */
  private static async memberUpdate(
    tx: Sql,
    spaceId: string,
    appId: string,
    memberId: string,
    req: DataEditInput,
    now: Date,
    signal: boolean,
  ): Promise<AppRowView> {
    const member = await new MemberRepository(tx).lock(appId, memberId);
    member.assertActive(now);
    const tables = new AppTableRepository(tx);
    const table = await tables.openOf(appId, req.table);
    if (!table?.memberInserts) throw new NotFound(AppDataService.MISSING);
    if (!table.memberEdits) throw new Forbidden('data', '고칠 수 없는 표예요');
    const values = await new AppFileRepository(tx).checked(table, req.values);
    const listened = signal && (await tables.listened(appId, `${table.name}.update`));
    await tables.asMember(member.id);
    if ((await tables.updateRow(table, req.id, values, now)) === 0)
      throw new NotFound('없는 줄이에요');
    // 공개하는 표: 고친 줄은 다시 임시
    if (table.publishes) await tables.redraft(table, req.id, member.id, now);
    const row = (await tables.readRow(table, req.id)) ?? {
      id: req.id,
      owner: member.id,
      ...values,
    };
    if (listened)
      await AppDataService.announce(tables, tx, spaceId, appId, table.name, 'update', row);
    return new AppRowView(row, member.id);
  }

  private static async memberDelete(
    tx: Sql,
    appId: string,
    memberId: string | null,
    req: DataRowInput,
  ): Promise<void> {
    const tables = new AppTableRepository(tx);
    const table = await tables.openOf(appId, req.table);
    if (!table?.memberInserts) throw new NotFound(AppDataService.MISSING);
    if (!table.memberEdits) throw new Forbidden('data', '지울 수 없는 표예요');
    await tables.asMember(memberId);
    if ((await tables.deleteRow(table, req.id)) === 0) throw new NotFound('없는 줄이에요');
  }

  /** 회원의 넣기 · 고치기를 듣는 함수에 알린다 (서버 역할로 돌아가 outbox에 남긴다) */
  private static async announce(
    tables: AppTableRepository,
    tx: Sql,
    spaceId: string,
    appId: string,
    table: string,
    op: 'insert' | 'update',
    row: Readonly<Record<string, unknown>>,
  ): Promise<void> {
    await tables.asServer();
    const data = { appId, table, op, rowId: String(row.id) };
    await new Outbox(tx).publish([new DomainEvent(AppDataService.CHANGED, 1, spaceId, data)]);
  }

  private static async openTable(tables: AppTableRepository, appId: string, name: string) {
    const table = await tables.openOf(appId, name);
    if (!table) throw new NotFound(AppDataService.MISSING);
    return table;
  }

  /** 관리자가 줄을 넣는다 (레슨 · 단어 같은 내용). 줄 하나라도 틀리면 아무것도 넣지 않는다. owner는 비운다 */
  async addRows(actor: Actor, req: AdminRowsInput): Promise<AppRowsAddedView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    return this.transaction((tx) => AppDataService.add(tx, spaceId, req, new Date(), true));
  }

  /** 대화의 제안(app_data)을 저장하지 않고 지나 본다: 그 공간의 열린 표인지 · 줄의 값이 선언에 맞는지 */
  async rehearseSetting(actor: Actor, change: SettingChangeInput): Promise<void> {
    const spaceId = SettingActor.spaceOf(actor);
    const req = AppDataService.rowsOf(change);
    await this.transaction((tx) => AppDataService.add(tx, spaceId, req, new Date(), false));
  }

  /**
   * 승인한 제안(app_data): 결재마다 한 번 줄을 넣고 결과(community.setting.changed)를 남긴다 (원칙 7: 방문자에게 보이는
   * 내용을 에이전트가 바로 바꾸지 않는다). 그사이 표가 닫혔거나 값이 맞지 않게 됐으면 실패로 끝난다
   */
  async applySetting(actor: Actor, change: SettingChangeInput): Promise<void> {
    const spaceId = SettingOutcome.spaceOf(actor, change.key);
    const req = AppDataService.rowsOf(change);
    await SettingOutcome.settle(
      (work) => this.transaction(work),
      SettingOutcome.topicOf('community'),
      spaceId,
      change.key,
      async (tx) => {
        await AppDataService.add(tx, spaceId, req, new Date(), true);
      },
    );
  }

  /** 제안의 본문 { app_id, table, rows } → 넣을 줄 */
  private static rowsOf(change: SettingChangeInput): AdminRowsInput {
    const { app_id: appId, table, rows } = change.body;
    return AdminRowsInput.from(String(appId ?? ''), String(table ?? ''), { rows });
  }

  /** 그 공간의 열린 표에 줄을 넣는다 (write가 거짓이면 검사만). 다른 공간의 표는 없는 표와 같다 */
  private static async add(
    tx: Sql,
    spaceId: string,
    req: AdminRowsInput,
    now: Date,
    write: boolean,
  ): Promise<AppRowsAddedView> {
    const tables = new AppTableRepository(tx);
    const table = await tables.openOf(req.appId, req.table);
    if (!table?.inSpace(spaceId)) throw new NotFound(AppDataService.MISSING);
    const rows = await new AppFileRepository(tx).checkedAll(table, req.rows);
    const [all] = await tables.countRows(table, null);
    if (all + rows.length > AppTable.ROWS_MAX) throw new RuleViolation('표가 가득 찼어요');
    if (write) for (const values of rows) await tables.insertRow(table, null, values, now);
    return new AppRowsAddedView(table.name, rows.length);
  }

  /** 관리자가 줄 하나를 지운다 (누가 쓴 줄이든) */
  async removeRow(actor: Actor, req: AdminRowInput): Promise<void> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    await this.transaction(async (tx) => {
      const tables = new AppTableRepository(tx);
      const table = await tables.openOf(req.appId, req.table);
      if (!table?.inSpace(spaceId)) throw new NotFound(AppDataService.MISSING);
      if ((await tables.deleteRow(table, req.id)) === 0) throw new NotFound('없는 줄이에요');
    });
  }

  private assertApp(actor: Actor, place: MemberPlace): Promise<void> {
    return this.lookups.assertVisible('app', actor, [place.appId], '없는 주소예요');
  }
}
