import { BaseRequest } from '../../platform';
import type { FileSourceSourceKind } from '../drive.tables';

// 프로젝트 파일로 비추기의 입력 (F2, 2026-12-12): task.output.filed · workshop.item.filed · task.web_find.filed 이벤트의 칸.
// 내용은 파일 해시(blobHash)나 글(body) 하나다
export class MirrorInput extends BaseRequest {
  private static readonly BODY_MAX = 200_000;

  private constructor(
    readonly source: FileSourceSourceKind,
    readonly sourceId: string,
    readonly n: number,
    readonly projectId: string,
    readonly title: string,
    readonly kind: string,
    readonly mime: string | null,
    readonly sizeBytes: number,
    readonly blobHash: string | null,
    readonly body: string | null,
  ) {
    super();
  }

  /** 글이면 문서로 비춘다 */
  get doc(): boolean {
    return this.blobHash === null;
  }

  /** task.output.filed: 결과물은 버전이 하나다 */
  static fromOutput(data: unknown): MirrorInput {
    return BaseRequest.read(
      data,
      (f) =>
        new MirrorInput(
          'output',
          f.uuid('outputId'),
          1,
          f.uuid('projectId'),
          f.text('name', 200),
          f.text('kind', 40),
          f.text('mime', 200),
          f.integer('sizeBytes', 0, Number.MAX_SAFE_INTEGER),
          f.text('blobHash', 64),
          null,
        ),
    );
  }

  /** task.web_find.filed: 찾기 흐름의 문서. 버전 n은 끝난 차례 수 (2026-12-12) */
  static fromWebFind(data: unknown): MirrorInput {
    return BaseRequest.read(
      data,
      (f) =>
        new MirrorInput(
          'web_find',
          f.uuid('webFindId'),
          f.integer('n', 1, 1_000_000),
          f.uuid('projectId'),
          f.text('title', 200),
          'find',
          null,
          0,
          null,
          f.text('body', MirrorInput.BODY_MAX),
        ),
    );
  }

  /** workshop.item.filed: 작업 결과물의 버전 n */
  static fromRoomItem(data: unknown): MirrorInput {
    return BaseRequest.read(
      data,
      (f) =>
        new MirrorInput(
          'room_item',
          f.uuid('itemId'),
          f.integer('n', 1, 1_000_000),
          f.uuid('projectId'),
          f.text('title', 200),
          f.text('itemKind', 40),
          f.optionalText('mime', 200),
          f.integer('sizeBytes', 0, Number.MAX_SAFE_INTEGER),
          f.optionalText('blobHash', 64),
          f.optionalText('body', MirrorInput.BODY_MAX),
        ),
    );
  }
}
