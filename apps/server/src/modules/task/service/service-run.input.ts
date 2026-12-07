import { createHash } from 'node:crypto';
import { BaseRequest } from '../../platform';
import type { ServiceRunAsk } from './service-run';

// 바깥 요청 입력의 모양 (docs/바깥연결.md, 2026-12-07). 뜻(format 값 · 답 모양)은 ServiceRun · JsonShape가 본다

/**
 * POST api/ext/v1/runs { requestId, instruction, label?, input?, doneWhen?, mustNot?, output?: { format?: text | json, schema? } }.
 * 위쪽의 format은 output.format의 옛 자리 (2026-12-07 첫 판). 기다리기는 GET의 waitSeconds로.
 * 같은 requestId는 처음 요청 (본문이 다르면 409, bodyHash로 견준다)
 */
export class ServiceRunInput extends BaseRequest implements ServiceRunAsk {
  static readonly INSTRUCTION_MAX = 8000;
  static readonly INPUT_MAX = 64 * 1024;
  static readonly WAIT_MAX = 25;
  /** 완료 조건 · 하지 말 것: 각각 10줄, 줄마다 200자 */
  static readonly LINES_MAX = 10;
  static readonly LINE_MAX = 200;

  private constructor(
    readonly requestId: string,
    readonly instruction: string,
    readonly label: string | null,
    readonly input: unknown,
    readonly format: string,
    readonly doneWhen: readonly string[],
    readonly mustNot: readonly string[],
    readonly schema: unknown,
  ) {
    super();
  }

  static from(raw: unknown): ServiceRunInput {
    const body = (raw ?? {}) as { input?: unknown; output?: { schema?: unknown } };
    const input = body.input ?? null;
    const schema = (typeof body.output === 'object' && body.output?.schema) || null;
    const { LINES_MAX, LINE_MAX } = ServiceRunInput;
    return BaseRequest.read(raw, (f) => {
      if (input !== null && Buffer.byteLength(JSON.stringify(input)) > ServiceRunInput.INPUT_MAX)
        f.reject('input', `${ServiceRunInput.INPUT_MAX / 1024}KB 이하여야 해요`);
      const output = body.output === undefined ? null : f.nested('output');
      return new ServiceRunInput(
        f.text('requestId', 100),
        f.text('instruction', ServiceRunInput.INSTRUCTION_MAX),
        f.optionalText('label', 60),
        input,
        output?.optionalText('format', 10) ?? f.optionalText('format', 10) ?? 'text',
        f.optionalTextList('doneWhen', LINES_MAX, LINE_MAX) ?? [],
        f.optionalTextList('mustNot', LINES_MAX, LINE_MAX) ?? [],
        schema,
      );
    });
  }

  /** 같은 requestId로 다시 보낸 것인지 견줄 값 (기다리는 시간은 빼고) */
  get bodyHash(): string {
    const body = [this.instruction, this.label, this.input, this.format];
    // 조건이 없는 요청은 첫 판(2026-12-07)과 같은 값: 이미 받은 요청을 다시 보내도 409가 되지 않게
    if (this.doneWhen.length + this.mustNot.length > 0 || this.schema !== null)
      body.push(this.doneWhen, this.mustNot, this.schema);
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
