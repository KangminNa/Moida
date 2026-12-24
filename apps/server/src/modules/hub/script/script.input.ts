import { BaseRequest } from '../../platform';
import { SCRIPT_EVENT_KIND, type ScriptEventKind } from '../hub.tables';
import { HubMessageInput } from '../link/hub-message.input';
import { ScriptPlanInput, ScriptSteps } from './script-plan.input';

// 스크립트 묶음의 입력 모양 (MCP 도구는 snake_case, 허브 메시지는 camelCase)

/** 기다리는 시간의 한도 (초). 더 길면 pending으로 돌려주고 hub_status로 다시 본다 */
const WAIT_MAX = 120;

/** hub_run { hub_id?, request_id, script, dry_run?, wait_seconds? }: hub_id를 비우면 대화가 고른 컴퓨터 (T3) */
export class HubRunInput extends BaseRequest {
  private constructor(
    readonly hubId: string | null,
    readonly requestId: string,
    readonly plan: ScriptPlanInput,
    readonly dryRun: boolean,
    readonly waitSeconds: number,
  ) {
    super();
  }

  static fromTool(raw: unknown): HubRunInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new HubRunInput(
          f.optionalText('hub_id', 36) === null ? null : f.uuid('hub_id'),
          f.requestId('request_id'),
          ScriptPlanInput.parse(f.nested('script')),
          f.optionalBoolean('dry_run'),
          f.optionalInteger('wait_seconds', 0, WAIT_MAX) ?? 30,
        ),
    );
  }
}

/** hub_reply { script_id, steps, wait_seconds? }: Moda에게 물은 자리부터 이어 할 단계 */
export class ScriptReplyInput extends BaseRequest {
  private constructor(
    readonly scriptId: string,
    readonly steps: ScriptSteps,
    readonly waitSeconds: number,
  ) {
    super();
  }

  static fromTool(raw: unknown): ScriptReplyInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new ScriptReplyInput(
          f.uuid('script_id'),
          // 손이 스크립트의 범위 안인지는 허브가 다시 본다 (여기서는 손 이름만)
          ScriptSteps.read(f, 'steps', ScriptPlanInput.HANDS),
          f.optionalInteger('wait_seconds', 0, WAIT_MAX) ?? 30,
        ),
    );
  }
}

/** hub_status { script_id, wait_seconds? } · hub_stop { script_id } · GET api/hub-scripts/:id */
export class ScriptIdInput extends BaseRequest {
  private constructor(
    readonly scriptId: string,
    readonly waitSeconds: number,
  ) {
    super();
  }

  static fromTool(raw: unknown): ScriptIdInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new ScriptIdInput(f.uuid('script_id'), f.optionalInteger('wait_seconds', 0, WAIT_MAX) ?? 0),
    );
  }

  static from(id: string): ScriptIdInput {
    return BaseRequest.read({ id }, (f) => new ScriptIdInput(f.uuid('id'), 0));
  }
}

/** 허브의 event { scriptId, kind, data?, result? }. result는 script.end에서만 (서버 메모리에 10분) */
export class ScriptEventInput extends BaseRequest {
  /** 허브가 알리는 사건 (stop은 서버가 적는다. reply는 로컬 스크립트의 답만, M3: 엔티티가 본다) */
  private static readonly FROM_HUB = SCRIPT_EVENT_KIND.filter((k) => k !== 'stop');
  /** 결과 본문의 한도 (JSON 글자 수). 화면 사진 하나가 들어가야 한다 (V1, 허브의 HubRuns.capped와 같은 값) */
  private static readonly RESULT_MAX = 384 * 1024;

  private constructor(
    readonly scriptId: string,
    readonly kind: ScriptEventKind,
    readonly data: Readonly<Record<string, unknown>>,
    readonly result: unknown,
  ) {
    super();
  }

  static from(raw: unknown): ScriptEventInput {
    return BaseRequest.read(raw, (f) => {
      HubMessageInput.only(f, raw, ['scriptId', 'kind', 'data', 'result']);
      const kind = f.text('kind', 20);
      const known = ScriptEventInput.FROM_HUB.find((k) => k === kind);
      if (kind && !known) f.reject('kind', `${ScriptEventInput.FROM_HUB.join(' · ')} 중 하나예요`);
      const result = (raw as Record<string, unknown> | null)?.result ?? null;
      if (result !== null && known !== 'script.end') f.reject('result', 'script.end에만 실어요');
      if (result !== null && JSON.stringify(result).length > ScriptEventInput.RESULT_MAX)
        f.reject('result', `${ScriptEventInput.RESULT_MAX / 1024}KB까지예요`);
      return new ScriptEventInput(
        f.uuid('scriptId'),
        known ?? 'step.start',
        f.optionalRecord('data'),
        result,
      );
    });
  }
}

/**
 * 허브의 script.local { id, taskId, script, dryRun } (M3 2026-12-20, docs/허브.md 5j): 앱의 로컬 MCP(pc_*)로 앱이 먼저 돌린
 * 스크립트의 기록. 모양은 hub_run의 script와 같은 규칙으로 본다 (어긋나면 앱이 그 스크립트를 멈춘다)
 */
export class ScriptLocalInput extends BaseRequest {
  private constructor(
    readonly scriptId: string,
    readonly taskId: string,
    readonly plan: ScriptPlanInput,
    readonly dryRun: boolean,
    /** 사람이 앱에서 누른 답이면 그 지켜보기 (V5b) */
    readonly watchId: string | null,
  ) {
    super();
  }

  static from(raw: unknown): ScriptLocalInput {
    return BaseRequest.read(raw, (f) => {
      HubMessageInput.only(f, raw, ['id', 'taskId', 'script', 'dryRun', 'watchId']);
      return new ScriptLocalInput(
        f.uuid('id'),
        f.uuid('taskId'),
        ScriptPlanInput.parse(f.nested('script')),
        f.optionalBoolean('dryRun'),
        (raw as { watchId?: unknown }).watchId === undefined ? null : f.uuid('watchId'),
      );
    });
  }
}

/** GET api/hubs/:id/scripts */
export class ScriptListInput extends BaseRequest {
  private constructor(readonly hubId: string) {
    super();
  }

  static from(hubId: string): ScriptListInput {
    return BaseRequest.read({ hubId }, (f) => new ScriptListInput(f.uuid('hubId')));
  }
}
