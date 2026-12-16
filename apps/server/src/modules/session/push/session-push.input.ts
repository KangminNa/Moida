import { BaseRequest } from '../../platform';

// MCP session_push 입력의 모양 (S1b). 뜻(이어지는 자리 · 겹침)은 Session이 본다
export class SessionPushInput extends BaseRequest {
  /** 조각 하나의 원본 바이트 끝 (MCP 본문 512KB 안에 base64로 들어가게) */
  static readonly CHUNK_MAX = 256 * 1024;
  static readonly FILE_KEY_MAX = 500;
  private static readonly DATA_MAX = Math.ceil(SessionPushInput.CHUNK_MAX / 3) * 4;
  private static readonly BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

  private constructor(
    readonly requestId: string,
    readonly tool: string,
    readonly fileKey: string,
    readonly fromByte: number,
    readonly data: Buffer,
  ) {
    super();
  }

  get toByte(): number {
    return this.fromByte + this.data.length;
  }

  static fromTool(raw: unknown): SessionPushInput {
    return BaseRequest.read(raw, (f) => {
      const text = f.text('data', SessionPushInput.DATA_MAX);
      if (!SessionPushInput.BASE64.test(text)) f.reject('data', 'base64가 아니에요');
      const data = Buffer.from(text, 'base64');
      if (data.length === 0) f.reject('data', '빈 조각이에요');
      return new SessionPushInput(
        f.requestId('request_id'),
        f.text('tool', 20),
        f.text('file_key', SessionPushInput.FILE_KEY_MAX),
        f.integer('from_byte', 0, Number.MAX_SAFE_INTEGER),
        data,
      );
    });
  }
}
