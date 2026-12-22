import { BaseEntity, BaseRequest, type RequestFields } from '../../platform';
import { HubRunInput } from './script.input';

// 보고 → 생각하고 → 하기 (H4e 2026-12-18, docs/허브.md 8k장). Moda가 화면 전체를 보고(hub_look) 몇 단계만 한 뒤(hub_act)
// 바뀐 화면을 다시 받아 다음을 정한다. 둘 다 hub_run과 같은 길(권한 · 줄 서기 · 확인 · 결과)로 가는 짧은 스크립트다

/** 데스크톱 손의 한 단계: { verb, args? } (exact) */
const STEP_VERB = /^[a-z][a-z_.]{0,39}$/;
/** 기다리는 시간의 한도 (초) */
const WAIT_MAX = 120;

/** hub_look { hub_id?, monitor?, app? }: 화면 전체 · 모든 창 · 데스크톱을 본다 (데스크톱 손의 전체 읽기 권한). app이면 그 앱의 사용법도 (V3b) */
export class HubLookInput extends BaseRequest {
  private constructor(readonly run: HubRunInput) {
    super();
  }

  static fromTool(raw: unknown): HubLookInput {
    return BaseRequest.read(raw, (f) => {
      const hubId = f.optionalText('hub_id', 36) === null ? null : f.uuid('hub_id');
      const monitor = f.optionalInteger('monitor', 1, 8);
      const app = f.optionalText('app', 100);
      return new HubLookInput(
        HubRunInput.fromTool({
          ...(hubId ? { hub_id: hubId } : {}),
          // 보기는 몇 번 불러도 같은 일이라 부를 때마다 새 열쇠
          request_id: `look:${BaseEntity.newId()}`,
          script: {
            goal: '화면 보기',
            scope: { hands: ['desktop'], apps: [] },
            steps: [HubActInput.look('screen', monitor, app)],
            limits: { seconds: 30, retries: 0, l2_turns: 0 },
          },
          wait_seconds: 30,
        }),
      );
    });
  }
}

/** hub_act { hub_id?, request_id, why, steps(1~3), apps?, look?, monitor?, wait_seconds? }: 몇 단계만 하고 바뀐 화면을 받는다 */
export class HubActInput extends BaseRequest {
  static readonly STEPS_MAX = 3;
  private static readonly LOOKS = ['screen', 'window', 'none'] as const;

  private constructor(readonly run: HubRunInput) {
    super();
  }

  static fromTool(raw: unknown): HubActInput {
    return BaseRequest.read(raw, (f) => {
      const hubId = f.optionalText('hub_id', 36) === null ? null : f.uuid('hub_id');
      const apps = f.optionalTextList('apps', 20, 100) ?? [];
      const look = HubActInput.lookOf(f, apps);
      const steps = f.nestedList('steps', HubActInput.STEPS_MAX).map((s) => HubActInput.step(s));
      if (steps.length === 0) f.reject('steps', '단계가 하나 이상 있어야 해요');
      const monitor = f.optionalInteger('monitor', 1, 8);
      const end = look === 'none' ? [] : [HubActInput.look(look, monitor)];
      return new HubActInput(
        HubRunInput.fromTool({
          ...(hubId ? { hub_id: hubId } : {}),
          request_id: f.requestId('request_id'),
          script: {
            // 왜 하는지가 허브 앱의 작업 중 표시 · 웹의 단계 줄에 그대로 보인다
            goal: f.text('why', 200),
            scope: { hands: ['desktop'], apps },
            steps: [...steps, ...end],
            limits: { seconds: 60, retries: 0, l2_turns: 0 },
            ...HubActInput.backgroundOf(f),
          },
          wait_seconds: f.optionalInteger('wait_seconds', 0, WAIT_MAX) ?? 60,
        }),
      );
    });
  }

  /** background를 적었으면 스크립트에 그대로 (모양은 ScriptPlanInput이 본다) */
  private static backgroundOf(f: RequestFields): Record<string, string> {
    const asked = f.optionalText('background', 4);
    return asked === null ? {} : { background: asked };
  }

  /** 끝에 붙이는 보기 단계 (화면 전체 또는 지금 창) */
  static look(
    look: 'screen' | 'window',
    monitor: number | null,
    app: string | null = null,
  ): Record<string, unknown> {
    return {
      kind: 'exact',
      hand: 'desktop',
      verb: look === 'screen' ? 'screen' : 'shot',
      args:
        look === 'screen'
          ? { ...(monitor === null ? {} : { monitor }), ...(app === null ? {} : { app }) }
          : {},
    };
  }

  /** 화면 전체는 데스크톱 전체 권한이라 apps를 비워야 한다. 비우면 screen, 앱을 적으면 그 창(window)이 기본 */
  private static lookOf(f: RequestFields, apps: readonly string[]): 'screen' | 'window' | 'none' {
    const asked = f.optionalText('look', 10);
    const known = HubActInput.LOOKS.find((l) => l === asked);
    if (asked !== null && !known) f.reject('look', 'screen · window · none 중 하나예요');
    const look = known ?? (apps.length === 0 ? 'screen' : 'window');
    if (look === 'screen' && apps.length > 0)
      f.reject('look', '화면 전체를 보려면 apps를 비워요 (앱을 적으면 window)');
    return look;
  }

  private static step(s: RequestFields): Record<string, unknown> {
    const verb = s.text('verb', 40);
    if (verb && !STEP_VERB.test(verb)) s.reject('verb', '소문자 · _ · . 만 써요');
    return { kind: 'exact', hand: 'desktop', verb, args: s.optionalRecord('args') };
  }
}
