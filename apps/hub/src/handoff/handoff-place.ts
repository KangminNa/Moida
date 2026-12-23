import type { Grant } from '../permits';
import { Permits } from '../permits';
import type { Git } from '../workspace/git';

/** 어디서 할까: 저장소 사본의 새 브랜치 · 그 폴더 그대로 · 폴더 없이 */
export type Where = 'copy' | 'here' | 'none';

/** 맡길 자리. dirty는 사본에 들어가지 않는 커밋 전 파일의 수 */
export interface Place {
  readonly where: Where;
  readonly folder: string | null;
  readonly dirty: number;
}

/** 맡기지 못하는 까닭. 글은 사람의 도구에 그대로 간다 */
export class HandoffError extends Error {}

/** 맡길 폴더를 정한다 (A2, docs/허브.md 5v). 사람에게 묻기 전에 안 될 것을 먼저 거른다. 서버도 다시 본다 */
export class HandoffPlace {
  constructor(
    private readonly git: Pick<Git, 'ask'>,
    /** 지금 받은 권한 */
    private readonly grants: () => readonly Grant[],
  ) {}

  async of(cwd: string | null, where: Where): Promise<Place> {
    if (where === 'none') return { where, folder: null, dirty: 0 };
    if (!cwd) throw new HandoffError('지금 폴더를 알 수 없어요. where를 none으로 맡겨 주세요');
    if (where === 'here') {
      this.assertWrite(cwd);
      return { where, folder: cwd, dirty: 0 };
    }
    const root = await this.git.ask(cwd, ['rev-parse', '--show-toplevel']).catch(() => null);
    if (!root)
      throw new HandoffError(
        `git 저장소가 아니라 사본을 만들 수 없어요 (${cwd}). 이 폴더에서 바로 하려면 where를 here로, 파일이 필요 없는 일이면 none으로 맡겨 주세요`,
      );
    if (!(await this.git.ask(root, ['rev-parse', '--verify', '-q', 'HEAD'])))
      throw new HandoffError('커밋이 하나도 없는 저장소라 사본을 만들 수 없어요');
    this.assertWrite(root);
    const status = (await this.git.ask(root, ['status', '--porcelain'])) ?? '';
    return { where, folder: root, dirty: status.split('\n').filter(Boolean).length };
  }

  private assertWrite(folder: string): void {
    const open = Permits.writableFolders(false, this.grants());
    if (open.some((granted) => Permits.covers('files', granted, folder))) return;
    throw new HandoffError(
      `Moda가 쓸 수 없는 폴더예요 (${folder}). 웹 콘솔의 컴퓨터 화면에서 이 폴더의 파일 쓰기를 허락한 뒤 다시 맡겨 주세요`,
    );
  }
}
