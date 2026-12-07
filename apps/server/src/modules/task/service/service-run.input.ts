import { createHash } from 'node:crypto';
import { BaseRequest } from '../../platform';
import type { ServiceRunAsk } from './service-run';

// 바깥 요청 입력의 모양 (docs/바깥연결.md, 2026-12-07). 뜻(format 값)은 ServiceRun이 본다

/**
 * POST api/ext/v1/runs { requestId, instruction, label?, input?, format?: text | json }. 기다리기는 GET의 waitSeconds로.
 * 같은 requestId는 처음 요청 (본문이 다르면 409, bodyHash로 견준다)
 */
export class ServiceRunInput extends BaseRequest implements ServiceRunAsk {
  static readonly INSTRUCTION_MAX = 8000;
  static readonly INPUT_MAX = 64 * 1024;
  static readonly WAIT_MAX = 25;

  private constructor(
    readonly requestId: string,
    readonly instruction: string,
    readonly label: string | null,
    readonly input: unknown,
    readonly format: string,
  ) {
    super();
  }

  static from(raw: unknown): ServiceRunInput {
    const input = (raw as { input?: unknown } | null)?.input ?? null;
    return BaseRequest.read(raw, (f) => {
      if (input !== null && Buffer.byteLength(JSON.stringify(input)) > ServiceRunInput.INPUT_MAX)
        f.reject('input', `${ServiceRunInput.INPUT_MAX / 1024}KB 이하여야 해요`);
      return new ServiceRunInput(
        f.text('requestId', 100),
        f.text('instruction', ServiceRunInput.INSTRUCTION_MAX),
        f.optionalText('label', 60),
        input,
        f.optionalText('format', 10) ?? 'text',
      );
    });
  }

  /** 같은 requestId로 다시 보낸 것인지 견줄 값 (기다리는 시간은 빼고) */
  get bodyHash(): string {
    const body = [this.instruction, this.label, this.input, this.format];
    return createHash('sha256').update(JSON.stringify(body)).digest('hex');
  }
}

/** GET api/ext/v1/runs/:id?waitSeconds= (0~25) */
export class ServiceRunWaitInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly waitSeconds: number,
  ) {
    super();
  }

  static from(id: string, wait: unknown): ServiceRunWaitInput {
    const seconds = wait === undefined || wait === '' ? null : Number(wait);
    return BaseRequest.read(
      { id, waitSeconds: seconds },
      (f) =>
        new ServiceRunWaitInput(
          f.uuid('id'),
          f.optionalInteger('waitSeconds', 0, ServiceRunInput.WAIT_MAX) ?? 0,
        ),
    );
  }
}
