import { BaseRequest, FileSniff, TooLarge, UnsupportedType } from '../../platform';
import { AppFile } from './app-file';

/** 표 · 칸 이름의 길이 (모양만, 있는지는 표의 선언이 본다) */
const NAME_MAX = 40;

/**
 * POST api/community/admin/:appId/files · POST api/community/files 의 본문: 그림 파일 그대로 (S5 남은 일, 칸 종류 file).
 * 형식은 머리글이 아니라 파일의 앞부분으로 본다 (PNG · JPEG · WebP · GIF, SVG는 스크립트를 담을 수 있어 받지 않는다)
 */
export class UploadFileInput extends BaseRequest {
  private static readonly IMAGES: readonly string[] = [
    FileSniff.PNG,
    FileSniff.JPEG,
    FileSniff.WEBP,
    FileSniff.GIF,
  ];

  private constructor(
    readonly bytes: Buffer,
    readonly mime: string,
  ) {
    super();
  }

  static from(body: unknown): UploadFileInput {
    // 그림 머리글이 아니면 본문을 읽지 않아서 Buffer가 아니다
    const mime = Buffer.isBuffer(body) ? FileSniff.mimeOf(body) : null;
    if (!mime || !UploadFileInput.IMAGES.includes(mime))
      throw new UnsupportedType('PNG · JPEG · WebP · GIF 그림만 올릴 수 있어요');
    if ((body as Buffer).length > AppFile.MAX_BYTES)
      throw new TooLarge(`그림은 ${AppFile.MAX_BYTES / 1024 / 1024}MB까지예요`);
    return new UploadFileInput(body as Buffer, mime);
  }
}

/** 관리자의 그림 올리기: 앱 id + 그림 */
export class AdminUploadInput extends BaseRequest {
  private constructor(
    readonly appId: string,
    readonly file: UploadFileInput,
  ) {
    super();
  }

  static from(appId: string, body: unknown): AdminUploadInput {
    const id = BaseRequest.read({ appId }, (f) => f.uuid('appId'));
    return new AdminUploadInput(id, UploadFileInput.from(body));
  }
}

/** GET api/community/file/…/:table/:id/:column: 공개한 줄의 그림 하나 */
export class RowFileInput extends BaseRequest {
  private constructor(
    readonly table: string,
    readonly id: string,
    readonly column: string,
  ) {
    super();
  }

  static from(table: string, id: string, column: string): RowFileInput {
    return BaseRequest.read(
      { table, id, column },
      (f) => new RowFileInput(f.text('table', NAME_MAX), f.uuid('id'), f.text('column', NAME_MAX)),
    );
  }
}
