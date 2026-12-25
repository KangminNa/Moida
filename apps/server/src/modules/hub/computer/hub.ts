import {
  Actor,
  BaseEntity,
  type ColumnRules,
  DomainEvent,
  Forbidden,
  RuleViolation,
  TableEntity,
  type Unchecked,
  ValueList,
} from '../../platform';
import { HUB_HAND, HUB_OS, type HubNew, type HubRow } from '../hub.tables';

/** 허브가 hello로 알리는 칸 (이름은 처음 한 번만, 그 뒤로는 관리자가 바꾼다) */
type HelloColumns = Pick<
  Unchecked<HubRow>,
  'name' | 'os' | 'arch' | 'app_version' | 'hands' | 'l2_ready' | 'l2_model' | 'parts' | 'confirms'
>;

// 허브 하나 (hub.hubs, H1 2026-12-17, docs/허브.md): 사람 컴퓨터에 깐 Moida 앱. 기기(account.devices, 프로필 hub)마다 한 줄.
// 허브가 연결될 때마다 hello로 OS · 손 · L2(빠른 모델) 준비를 알린다. 멈춤(paused)은 사람이 웹이나 그 컴퓨터에서 건다.
// 연결 여부는 저장하지 않는다 (서버 메모리 HubLinks): 표에는 마지막으로 본 때만
export class Hub extends TableEntity<HubRow, HubNew> {
  /** 허브 · 권한 · 스크립트가 바뀌면 보내는 변경 신호의 주제 (id = 허브 id, 웹 설정 › 컴퓨터, H1d) */
  static readonly SIGNAL = 'hub';
  private static readonly RULES: ColumnRules<HubRow> = {
    name: (v) => Hub.trimmed(v, 'name', 80),
    os: (v) => {
      if (!ValueList.has(HUB_OS, v)) throw new RuleViolation(`모르는 OS예요: ${v}`);
      return v;
    },
    arch: (v) => Hub.trimmed(v, 'arch', 20),
    app_version: (v) => Hub.trimmed(v, 'app_version', 40),
    hands: (v) => {
      const hands = [...new Set(v)];
      if (!hands.every((h) => ValueList.has(HUB_HAND, h)))
        throw new RuleViolation(`모르는 손이 있어요: ${hands.join(', ')}`);
      return hands.filter((h) => ValueList.has(HUB_HAND, h));
    },
    l2_ready: (v) => v,
    l2_model: (v) => (v === null ? null : Hub.trimmed(v, 'l2_model', 80)),
    parts: (v) => v,
    confirms: (v) => v,
  };

  get spaceId(): string {
    return this.row.space_id;
  }

  get name(): string {
    return this.row.name;
  }

  /** 이 컴퓨터를 연결한 팀원. null이면 관리자 (O5a) */
  get ownerId(): string | null {
    return this.row.owner_id ?? null;
  }

  /** 새 권한을 그 컴퓨터의 사람에게 물을 줄 아는 앱인가. 옛 앱이면 준 때 바로 켜진다 */
  get confirms(): boolean {
    return this.row.confirms === true;
  }

  get os(): string {
    return this.row.os;
  }

  static open(
    spaceId: string,
    deviceId: string,
    ownerId: string | null,
    hello: HelloColumns,
    now: Date,
  ): Hub {
    const hub = new Hub(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        device_id: deviceId,
        owner_id: ownerId,
        name: '',
        os: 'linux',
        arch: '',
        app_version: '',
        last_seen_at: now,
        created_at: now,
        updated_at: now,
      },
      true,
    );
    hub.accept(hello, Hub.RULES);
    return hub;
  }

  static restore(row: HubRow): Hub {
    return new Hub(row);
  }

  /** 다시 연결될 때: 이름 빼고 허브가 아는 칸을 새로 적는다 */
  greet(hello: HelloColumns, now: Date): void {
    const { name: _name, ...rest } = hello;
    this.accept(rest, Hub.RULES);
    this.seen(now);
  }

  /** L2(빠른 모델) 준비가 바뀌었다 (허브의 state) */
  noteL2(ready: boolean, model: string | null): void {
    this.accept({ l2_ready: ready, l2_model: model }, Hub.RULES);
  }

  /** 허브에서 도는 오래 도는 명령 목록 (허브의 state, H3b). 통째로 바꾼다 */
  noteProcs(procs: readonly Readonly<Record<string, string>>[]): void {
    this.put('procs', procs);
  }

  seen(now: Date): void {
    this.put('last_seen_at', now);
    this.put('updated_at', now);
  }

  /** 멈추기 · 풀기 (웹의 관리자, 또는 그 컴퓨터의 사람) */
  pause(paused: boolean, now: Date): void {
    if (this.row.paused === paused) return;
    this.put('paused', paused);
    this.put('updated_at', now);
  }

  /**
   * 그 컴퓨터의 사람이 멈춤 단축키를 눌렀다 (H4h 2026-12-19, docs/허브.md 5g): 허브는 제 스크립트 · 셸을 이미 멈췄고,
   * 이 컴퓨터를 향한 대화의 도는 일은 task가 이벤트를 받아 멈춘다
   */
  halt(reason: string, now: Date): void {
    this.record(
      new DomainEvent('hub.computer.halted', 1, this.row.space_id, { hubId: this.id, reason }),
    );
    this.seen(now);
  }

  rename(name: string, now: Date): void {
    this.accept({ name }, Hub.RULES);
    this.put('updated_at', now);
  }

  /** 허브 앱의 기기 id (허브 앱만: 관리자는 모든 권한을 가져 권한 이름만으로 가르지 않는다) */
  static deviceOf(actor: Actor): string {
    if (actor.kind !== 'device' || !actor.can(Actor.HUB) || actor.id === null)
      throw new Forbidden(Actor.HUB, '허브 앱만 할 수 있어요');
    return actor.id;
  }

  /** 이 허브를 쓰는 기기인가 (허브 앱은 자기 허브만 다룬다) */
  isDevice(deviceId: string | null): boolean {
    return this.row.device_id === deviceId;
  }

  private static trimmed(value: string, column: string, max: number): string {
    const text = value.trim();
    if (text.length === 0 || text.length > max)
      throw new RuleViolation(`${column}은 1~${max}자여야 해요`);
    return text;
  }
}
