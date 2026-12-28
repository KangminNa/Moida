import { BaseRequest, type RequestFields } from '../../platform';
import { HUB_HAND } from '../hub.tables';

// Moda가 쓰는 스크립트의 모양 (H1 2026-12-17, docs/허브.md 3장). 모양만 본다: 권한 · 연결은 ScriptGate가, 동작은 허브가 본다.
// 서버는 스크립트를 그대로 jsonb로 두고 허브에 넘긴다. 화면 · 파일 내용은 들어 있지 않다 (Moda가 쓴 계획일 뿐)
//
//   { goal, scope: { hands, sites?, apps?, folders? }, steps: Step[], success?: Condition,
//     limits?: { seconds, retries, l2_turns }, background?: 'auto' | 'on' | 'off' }
//   background(배경 창 모드, docs/허브.md 5i): on이면 창을 앞으로 가져오지 않고 접근성 동작으로만 한다.
//   auto(기본)는 그 컴퓨터의 사람이 1분 안에 손댔으면 on. 마우스 · 키보드로만 되는 동작은 needs_front로 멈춘다
//   (desktop.do는 그 컴퓨터의 사람에게 한 번 묻고 앞에서 잇는다, 5i-3)
//   Step = { kind: 'exact', hand, verb, args?, expect? } | { kind: 'intent', text, expect? }
//   Condition = { text?, url?, path?, event? }

/** 손 · 대상 범위 */
class ScriptScope {
  constructor(
    readonly hands: readonly string[],
    readonly sites: readonly string[],
    readonly apps: readonly string[],
    readonly folders: readonly string[],
  ) {}

  static read(f: RequestFields): ScriptScope {
    const hands = f.optionalTextList('hands', HUB_HAND.length, 20) ?? [];
    if (hands.length === 0) f.reject('hands', '손을 하나 이상 골라야 해요');
    for (const hand of hands)
      if (hand === ScriptPlanInput.OLD_BROWSER) f.reject('hands', ScriptPlanInput.BROWSER_MOVED);
      else if (!(HUB_HAND as readonly string[]).includes(hand))
        f.reject('hands', `${ScriptPlanInput.HANDS.join(' · ')} 중에서 골라요`);
    return new ScriptScope(
      hands,
      f.optionalTextList('sites', ScriptPlanInput.TARGETS_MAX, 253) ?? [],
      f.optionalTextList('apps', ScriptPlanInput.TARGETS_MAX, 100) ?? [],
      f.optionalTextList('folders', ScriptPlanInput.TARGETS_MAX, 500) ?? [],
    );
  }
}

/** 단계 목록 (스크립트의 steps, hub_reply의 steps) */
export class ScriptSteps {
  private static readonly VERB = /^[a-z][a-z_.]{0,39}$/;

  private constructor(
    readonly written: readonly Readonly<Record<string, unknown>>[],
    /** intent 단계가 있는가 (L2가 있어야 한다) */
    readonly needsL2: boolean,
  ) {}

  /** exact 단계의 동작들 (손.동작) */
  get verbs(): string[] {
    return this.written.filter((s) => s.kind === 'exact').map((s) => `${s.hand}.${s.verb}`);
  }

  static read(f: RequestFields, name: string, hands: readonly string[]): ScriptSteps {
    const steps = f.nestedList(name, ScriptPlanInput.STEPS_MAX);
    if (steps.length === 0) f.reject(name, '단계가 하나 이상 있어야 해요');
    let needsL2 = false;
    const written = steps.map((s) => {
      const kind = s.text('kind', 10);
      const expect = ScriptPlanInput.condition(s, 'expect');
      if (kind === 'intent') {
        needsL2 = true;
        return { kind, text: s.text('text', 500), ...(expect ? { expect } : {}) };
      }
      if (kind !== 'exact') {
        s.reject('kind', 'exact나 intent여야 해요');
        return {};
      }
      const hand = s.text('hand', 20);
      if (hand && !hands.includes(hand)) s.reject('hand', 'scope.hands 안의 손이어야 해요');
      const verb = s.text('verb', 40);
      if (verb && !ScriptSteps.VERB.test(verb)) s.reject('verb', '소문자 · _ · . 만 써요');
      return { kind, hand, verb, args: s.optionalRecord('args'), ...(expect ? { expect } : {}) };
    });
    return new ScriptSteps(written, needsL2);
  }
}

/** 스크립트 하나 (hub_run의 script) */
export class ScriptPlanInput extends BaseRequest {
  static readonly STEPS_MAX = 50;
  static readonly TARGETS_MAX = 20;
  static readonly SECONDS_MAX = 900;
  private static readonly CONDITION = ['text', 'url', 'path', 'event'] as const;
  /** jsonb로 둘 스크립트 전체의 한도 (스크립트는 계획이지 내용이 아니다) */
  private static readonly BYTES_MAX = 32 * 1024;
  /** 없앤 손 (H4f 2026-12-18): 표의 값 목록에는 남아 있지만 새 스크립트 · 권한 · 명령에는 받지 않는다 */
  static readonly OLD_BROWSER = 'browser';
  static readonly BROWSER_MOVED =
    'browser 손은 없어요. 브라우저도 desktop 손으로 다뤄요: open { app: "chrome", url }, 사이트 범위는 scope.sites';
  /** 지금 쓰는 손 */
  static readonly HANDS = HUB_HAND.filter((h) => h !== ScriptPlanInput.OLD_BROWSER);
  /** 배경 창 모드 (docs/허브.md 5i) */
  static readonly BACKGROUNDS = ['auto', 'on', 'off'] as const;

  private constructor(
    readonly goal: string,
    readonly scope: ScriptScope,
    private readonly steps: ScriptSteps,
    private readonly body: Readonly<Record<string, unknown>>,
  ) {
    super();
  }

  /** intent 단계가 있는가 (L2가 있어야 한다) */
  get needsL2(): boolean {
    return this.steps.needsL2;
  }

  get verbs(): readonly string[] {
    return this.steps.verbs;
  }

  /** goal을 주면 그것으로 (명령의 틀은 goal 없이 저장한다, T8) */
  static parse(f: RequestFields, given?: string): ScriptPlanInput {
    const goal = given ?? f.text('goal', 500);
    const scope = ScriptScope.read(f.nested('scope'));
    const steps = ScriptSteps.read(f, 'steps', scope.hands);
    const success = ScriptPlanInput.condition(f, 'success');
    const limits = Object.keys(f.optionalRecord('limits')).length > 0 ? f.nested('limits') : null;
    const background = ScriptPlanInput.backgroundOf(f);
    const body = {
      goal,
      scope: {
        hands: scope.hands,
        sites: scope.sites,
        apps: scope.apps,
        folders: scope.folders,
      },
      steps: steps.written,
      ...(success ? { success } : {}),
      limits: {
        seconds: limits?.optionalInteger('seconds', 1, ScriptPlanInput.SECONDS_MAX) ?? 120,
        retries: limits?.optionalInteger('retries', 0, 5) ?? 1,
        l2_turns: limits?.optionalInteger('l2_turns', 0, 60) ?? 20,
      },
      ...(background ? { background } : {}),
    };
    if (JSON.stringify(body).length > ScriptPlanInput.BYTES_MAX)
      f.reject('steps', `스크립트는 ${ScriptPlanInput.BYTES_MAX / 1024}KB까지예요`);
    return new ScriptPlanInput(goal, scope, steps, body);
  }

  /** 적지 않으면 null (허브가 auto로 다룬다) */
  private static backgroundOf(f: RequestFields): string | null {
    const asked = f.optionalText('background', 4);
    if (asked === null) return null;
    if (!(ScriptPlanInput.BACKGROUNDS as readonly string[]).includes(asked))
      f.reject('background', 'auto · on · off 중 하나예요');
    return asked;
  }

  /** 명령의 틀을 펼친 것 (T8): 모양은 Moda가 쓴 스크립트와 같은 규칙으로 본다 */
  static of(raw: unknown): ScriptPlanInput {
    return BaseRequest.read(raw, (f) => ScriptPlanInput.parse(f));
  }

  /** 명령의 틀로 둘 모양 (goal 빼고) */
  template(): Readonly<Record<string, unknown>> {
    const { goal: _goal, ...rest } = this.body;
    return rest;
  }

  /** jsonb로 둘 모양 (허브에 그대로 간다) */
  toJSON(): Readonly<Record<string, unknown>> {
    return this.body;
  }

  /** 끝 조건 · 단계의 기대: 칸이 하나 이상 있어야 한다. 없으면 null */
  static condition(f: RequestFields, name: string): Record<string, string> | null {
    const raw = f.optionalRecord(name);
    if (Object.keys(raw).length === 0) return null;
    const inner = f.nested(name);
    const found: Record<string, string> = {};
    for (const key of ScriptPlanInput.CONDITION) {
      const value = inner.optionalText(key, 500);
      if (value !== null) found[key] = value;
    }
    for (const key of Object.keys(raw))
      if (!(ScriptPlanInput.CONDITION as readonly string[]).includes(key))
        inner.reject(key, `${ScriptPlanInput.CONDITION.join(' · ')}만 써요`);
    return found;
  }
}
