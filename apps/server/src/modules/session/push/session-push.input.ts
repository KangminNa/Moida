import { BaseRequest } from '../../platform';

// MCP session_push 입력의 모양 (S1b, 러너의 task_id는 S1c). 뜻(이어지는 자리 · 겹침)은 Session이 본다
export class SessionPushInput extends BaseRequest {
  /** 조각 하나의 원본 바이트 끝 (MCP 본문 512KB 안에 base64로 들어가게) */
  static readonly CHUNK_MAX = 256 * 1024;
  static readonly FILE_KEY_MAX = 500;
  static readonly TITLE_MAX = 200;
  private static readonly DATA_MAX = Math.ceil(SessionPushInput.CHUNK_MAX / 3) * 4;
  private static readonly BASE64 = /^[A-Za-z0-9+/]*={0,2}$/;

  private constructor(
    readonly requestId: string,
    readonly tool: string,
    readonly fileKey: string,
    readonly fromByte: number,
    readonly data: Buffer,
    /** 서버 러너가 넣는 Moda 세션이면 그 세션을 만든 일 (S1c). 기기의 세션이면 null */
    readonly taskId: string | null,
    /** 세션 파일 바깥의 제목 (Codex session_index의 thread_name, S1e). data가 비면 제목만 바꾼다 */
    readonly title: string | null,
  ) {
    super();
  }

  get toByte(): number {
    return this.fromByte + this.data.length;
  }

  static fromTool(raw: unknown): SessionPushInput {
    return BaseRequest.read(raw, (f) => {
      const text = f.optionalText('data', SessionPushInput.DATA_MAX) ?? '';
      if (!SessionPushInput.BASE64.test(text)) f.reject('data', 'base64가 아니에요');
      const data = Buffer.from(text, 'base64');
      const title = f.optionalText('title', SessionPushInput.TITLE_MAX);
      if (data.length === 0 && title === null)
        f.reject('data', '빈 조각이에요 (제목만 바꿀 때는 title과 함께)');
      return new SessionPushInput(
        f.requestId('request_id'),
        f.text('tool', 20),
        f.text('file_key', SessionPushInput.FILE_KEY_MAX),
        f.integer('from_byte', 0, Number.MAX_SAFE_INTEGER),
        data,
        f.optionalText('task_id', 36) === null ? null : f.uuid('task_id'),
        title,
      );
    });
  }
}
