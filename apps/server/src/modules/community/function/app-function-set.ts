import { BaseEntity, NotFound, TableEntity } from '../../platform';
import type { AppFunctionNew, AppFunctionRow } from '../community.tables';
import { ShownOrder } from '../data/shown-order.policy';
import { FunctionSchedule, type FunctionScheduleSpec } from './function-schedule.policy';

/** 누가 부르는가: 앱 화면의 방문자 · 회원, 콘솔의 관리자 */
export type FunctionCaller = 'visitor' | 'member' | 'admin';

/** 함수 하나의 선언 (blog의 AppFunctionsSpec이 모양을 본 것) + 코드 파일 */
export interface FunctionDeclared {
  call: FunctionCaller | false;
  schedule: FunctionScheduleSpec | null;
  on: readonly string[];
  webhook: boolean;
  /** "app"이면 회원의 호출도 앱 자신의 데이터 권한으로 (moida.member는 그대로). 옛 줄에는 없다 */
  as?: 'app' | null;
  file: string;
}

// 앱 하나의 함수 묶음 (community.app_functions, docs/앱함수.md 2장): 지금 보이는 버전이 선언한 함수 · 나갈 주소 · 비밀 이름 · 코드 해시.
// blog.app_code.shown이 올 때마다 그 버전의 선언으로 바꾼다 (declare). 공개하지 않은(확인 대기) 버전의 함수는 여기 오지 않아 돌지 않는다.
// 스케줄은 함수마다 다음 때(due)와 그 가운데 가장 이른 때(next_due_at)를 둔다: 스케줄 에이전트가 next_due_at으로 찾는다.
export class AppFunctionSet extends TableEntity<AppFunctionRow, AppFunctionNew> {
  private static readonly CALL_RANK: Readonly<Record<FunctionCaller, number>> = {
    visitor: 0,
    member: 1,
    admin: 2,
  };

  static open(spaceId: string, appId: string, seq: number, now: Date): AppFunctionSet {
    return new AppFunctionSet(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        app_id: appId,
        applied_seq: seq,
        functions: {},
        outbound: [],
        secrets: [],
        code: {},
        modules: [],
        due: {},
        next_due_at: null,
        created_at: now,
        updated_at: now,
      },
      true,
    );
  }

  static restore(row: AppFunctionRow): AppFunctionSet {
    return new AppFunctionSet(row);
  }

  get appId(): string {
    return this.row.app_id;
  }

  get spaceId(): string {
    return this.row.space_id;
  }

  /** 지금 보이는 버전 */
  get seq(): number {
    return this.row.applied_seq;
  }

  get outbound(): readonly string[] {
    return this.row.outbound;
  }

  get secretNames(): readonly string[] {
    return this.row.secrets;
  }

  /** functions/ 아래 파일 이름 → 해시 */
  get code(): Readonly<Record<string, string>> {
    return (this.row.code ?? {}) as Record<string, string>;
  }

  /** 함수가 부를 수 있는 모듈 (moida.json modules의 플러그인 이름) */
  get modules(): readonly string[] {
    return this.row.modules ?? [];
  }

  /** moida.module(이름): 보이는 버전의 modules에 적은 플러그인만. 아니면 없는 것과 같다 (404) */
  assertModule(name: string): void {
    if (!this.modules.includes(name)) throw new NotFound(`선언하지 않은 모듈이에요: ${name}`);
  }

  get functions(): Readonly<Record<string, FunctionDeclared>> {
    return (this.row.functions ?? {}) as Record<string, FunctionDeclared>;
  }

  /**
   * 보이는 버전의 선언으로 바꾼다. 마지막으로 맞춘 보인 순서보다 앞선 사건이면 넘긴다 (늦게 온 이벤트, ShownOrder).
   * 버전 번호(seq)로 가리지 않는다: 앞 버전으로 되돌리기도 새 보이기다 (2026-11-29).
   * 스케줄이 그대로인 함수는 다음 때를 두고, 새로 생기거나 바뀐 스케줄은 지금부터 잰다
   */
  declare(
    seq: number,
    order: number | null,
    functions: Readonly<Record<string, FunctionDeclared>>,
    outbound: readonly string[],
    secrets: readonly string[],
    code: Readonly<Record<string, string>>,
    modules: readonly string[],
    now: Date,
  ): void {
    if (!this.isNew && !ShownOrder.applies(this.row.shown_order ?? null, order)) return;
    if (order !== null) this.put('shown_order', order);
    const before = this.functions;
    const kept = (this.row.due ?? {}) as Record<string, string>;
    const due: Record<string, string> = {};
    for (const [name, spec] of Object.entries(functions)) {
      if (!spec.schedule) continue;
      const same = JSON.stringify(before[name]?.schedule ?? null) === JSON.stringify(spec.schedule);
      const next =
        same && kept[name] ? new Date(kept[name]) : FunctionSchedule.next(spec.schedule, now);
      if (next) due[name] = next.toISOString();
    }
    this.put('applied_seq', seq);
    this.put('functions', functions);
    this.put('outbound', [...outbound]);
    this.put('secrets', [...secrets]);
    this.put('code', code);
    this.put('modules', [...modules]);
    this.putDue(due, now);
  }

  /** 앱 화면 · 콘솔에서 부를 함수. call 규칙보다 낮은 요청자 · 없는 함수는 없는 함수와 같다 (404) */
  callable(name: string, by: FunctionCaller): FunctionDeclared {
    const spec = this.functions[name];
    if (!spec) throw new NotFound('없는 함수예요');
    if (by === 'admin') return spec;
    if (spec.call === false || AppFunctionSet.CALL_RANK[by] < AppFunctionSet.CALL_RANK[spec.call])
      throw new NotFound('없는 함수예요');
    return spec;
  }

  /** 웹훅으로 부를 함수 (webhook: true만) */
  hook(name: string): FunctionDeclared {
    const spec = this.functions[name];
    if (!spec?.webhook) throw new NotFound('없는 웹훅이에요');
    return spec;
  }

  /** 이 표의 이 바뀜(insert · update)을 듣는 함수들 */
  listening(table: string, op: string): string[] {
    const event = `${table}.${op}`;
    return Object.entries(this.functions)
      .filter(([, spec]) => spec.on.includes(event))
      .map(([name]) => name);
  }

  /** 때가 된 스케줄 함수들 */
  dueAt(now: Date): string[] {
    const due = (this.row.due ?? {}) as Record<string, string>;
    return Object.entries(due)
      .filter(([, at]) => new Date(at).getTime() <= now.getTime())
      .map(([name]) => name);
  }

  /** 부른 스케줄 함수들의 다음 때를 지금부터 다시 잰다 (밀린 회차는 한 번만 부른다) */
  ran(names: readonly string[], now: Date): void {
    const due = { ...((this.row.due ?? {}) as Record<string, string>) };
    for (const name of names) {
      const next = FunctionSchedule.next(this.functions[name]?.schedule ?? null, now);
      if (next) due[name] = next.toISOString();
      else delete due[name];
    }
    this.putDue(due, now);
  }

  private putDue(due: Record<string, string>, now: Date): void {
    const times = Object.values(due).map((at) => new Date(at).getTime());
    this.put('due', due);
    this.put('next_due_at', times.length === 0 ? null : new Date(Math.min(...times)));
    this.put('updated_at', now);
  }
}
