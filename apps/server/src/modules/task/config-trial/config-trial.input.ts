import { BaseRequest } from '../../platform';
import { ConfigTrial, type ConfigTrialFields } from './config-trial';

/**
 * 견주기 열기 { kind, agent_id?, candidate, reason?, cost_margin? }: 관리자의 POST api/config-trials(camelCase도 받는다)와
 * Moda의 능력 task_trial_propose. 모양만 본다 (값 목록 · 에이전트 유무는 ConfigTrial이 본다)
 */
export class ProposeTrialInput extends BaseRequest {
  private constructor(readonly fields: ConfigTrialFields) {
    super();
  }

  static from(raw: unknown): ProposeTrialInput {
    const body = (raw ?? {}) as Record<string, unknown>;
    const agentKey = 'agentId' in body ? 'agentId' : 'agent_id';
    const marginKey = 'costMargin' in body ? 'costMargin' : 'cost_margin';
    return BaseRequest.read(raw, (f) => {
      const hasAgent = body[agentKey] !== undefined && body[agentKey] !== null;
      return new ProposeTrialInput({
        kind: f.text('kind', 20),
        agentId: hasAgent ? f.uuid(agentKey) : null,
        candidate: f.text('candidate', 120),
        reason: f.optionalText('reason', ConfigTrial.REASON_MAX) ?? '',
        costMargin: f.optionalInteger(marginKey, 0, 200),
      });
    });
  }
}

/** POST api/config-trials/:id/drop { version, note? }: 관리자가 거둔다 */
export class DropTrialInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly version: number,
    readonly note: string,
  ) {
    super();
  }

  static from(id: string, raw: unknown): DropTrialInput {
    return BaseRequest.read(
      { ...(raw as object), id },
      (f) =>
        new DropTrialInput(
          f.uuid('id'),
          f.version(),
          f.optionalText('note', ConfigTrial.NOTE_MAX) ?? '',
        ),
    );
  }
}
