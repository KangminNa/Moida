import { BaseRequest } from '../../platform';
import { SITE_FLOW_STATE, type SiteFlowState } from '../hub.tables';
import { HubMessageInput } from '../link/hub-message.input';
import type { SiteFlowGiven } from './site-flow';

const WHY = ['saved', 'switched', 'status'] as const;
const STATE = [...SITE_FLOW_STATE, 'gone'] as const;

/**
 * 앱의 flow.state { flowId, taskId, site, name, api, key, everyMinutes, instruction, why, on, state, reason }.
 * why: saved 세션에서 켬 · 바꿈, switched 앱에서 켜고 끔 · 지움(state gone), status 모습만
 */
export class FlowStateInput extends BaseRequest {
  private static readonly KEYS = [
    'flowId',
    'taskId',
    'site',
    'name',
    'api',
    'key',
    'everyMinutes',
    'instruction',
    'why',
    'on',
    'state',
    'reason',
  ];

  private constructor(
    readonly flowId: string,
    readonly taskId: string,
    readonly why: (typeof WHY)[number],
    readonly on: boolean,
    /** gone이면 앱에서 지웠다 */
    readonly state: SiteFlowState | 'gone',
    readonly reason: string | null,
    readonly instruction: string,
    readonly given: SiteFlowGiven,
  ) {
    super();
  }

  static from(raw: unknown): FlowStateInput {
    return BaseRequest.read(raw, (f) => {
      HubMessageInput.only(f, raw, FlowStateInput.KEYS);
      const [why, state] = [f.text('why', 20), f.text('state', 20)];
      const cause = WHY.find((w) => w === why);
      const now = STATE.find((s) => s === state);
      if (!cause) f.reject('why', `${WHY.join(' · ')} 중 하나여야 해요`);
      if (!now) f.reject('state', `${STATE.join(' · ')} 중 하나여야 해요`);
      return new FlowStateInput(
        f.uuid('flowId'),
        f.uuid('taskId'),
        cause ?? 'status',
        f.boolean('on'),
        now ?? 'off',
        f.optionalText('reason', 40),
        f.text('instruction', 2000),
        {
          site: f.text('site', 253),
          name: f.text('name', 60),
          api: f.text('api', 40),
          key: f.text('key', 200),
          everyMinutes: f.integer('everyMinutes', 5, 60),
        },
      );
    });
  }
}

/** 앱의 flow.new { flowId, batch, count, missed }. 새것의 수뿐이다 */
export class FlowNewInput extends BaseRequest {
  private static readonly KEYS = ['flowId', 'batch', 'count', 'missed'];

  private constructor(
    readonly flowId: string,
    readonly batch: string,
    readonly count: number,
    readonly missed: boolean,
  ) {
    super();
  }

  static from(raw: unknown): FlowNewInput {
    return BaseRequest.read(raw, (f) => {
      HubMessageInput.only(f, raw, FlowNewInput.KEYS);
      return new FlowNewInput(
        f.uuid('flowId'),
        f.uuid('batch'),
        f.integer('count', 1, 10_000),
        f.boolean('missed'),
      );
    });
  }
}
