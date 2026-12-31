import { BaseRequest } from '../../platform';

/**
 * MCP work_in_folder { folder?, found?, direct? } (docs/허브.md 5d-11장, 작업 토큰): 화면에서 하던 회차를 그 컴퓨터의 폴더로 옮긴다.
 * folder가 없으면 고를 수 있는 폴더만 돌려준다
 */
export class WorkFolderInput extends BaseRequest {
  static readonly FOUND_MAX = 2000;

  private constructor(
    readonly folder: string | null,
    /** 지금까지 화면에서 알아낸 것. CLI가 앞 대화를 잇지 못했을 때도 남게 지시문에 싣는다 */
    readonly found: string | null,
    /** 사본을 만들 수 없는 저장소의 원본을 바로 고친다 (사람이 그러라고 한 때만) */
    readonly direct: boolean,
  ) {
    super();
  }

  static from(raw: unknown): WorkFolderInput {
    return BaseRequest.read(raw, (f) => {
      const folder = f.optionalText('folder', 600)?.trim() || null;
      const found = f.optionalText('found', WorkFolderInput.FOUND_MAX)?.trim() || null;
      if (folder !== null && found === null)
        f.reject('found', '화면에서 알아낸 것과 고칠 것을 적어요');
      return new WorkFolderInput(folder, found, f.optionalBoolean('direct'));
    });
  }
}
