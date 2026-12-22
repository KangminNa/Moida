import { Injectable } from '@nestjs/common';
import { type Actor, BaseService, Conflict, Database } from '../../platform';
import type { CodeDiscardInput, CodeSaveInput } from './code.input';
import { CodeQuery } from './code.query';
import { type CodeChangesView, CodeFileView, type CodeSide } from './code.view';
import { CodeLink } from './code-link';

// 코드 화면 쓰기 (O3 2026-12-22, docs/허브.md 5o): 사람이 누른 저장 · 되돌리기를 그 컴퓨터의 앱이 한다. 관리자만.
// 저장은 Moda가 일하는 중에도 되고(그사이 바뀐 파일이면 409 file_changed), 되돌리기는 Moda가 쉴 때만
@Injectable()
export class CodeService extends BaseService {
  constructor(
    db: Database,
    private readonly link: CodeLink,
    private readonly query: CodeQuery,
  ) {
    super(db);
  }

  async save(actor: Actor, req: CodeSaveInput): Promise<CodeFileView> {
    const { hubId, dir, path, sha, text } = req;
    const ask = { op: 'save', path, sha, text } as const;
    const { file } = await this.link.ask<{ file: CodeSide }>(actor, hubId, dir, ask);
    return new CodeFileView(path, file);
  }

  /** 고른 파일을 마지막 커밋으로. 지금 내용은 앱이 먼저 그 컴퓨터에 남긴다 (7일). 남은 바뀐 것을 돌려준다 */
  async discard(actor: Actor, req: CodeDiscardInput): Promise<CodeChangesView> {
    actor.assertOwner();
    const { hubId, dir, paths } = req;
    if (await this.link.working(actor, hubId, dir))
      throw new Conflict('Moda가 이 폴더에서 일하는 중이에요. 끝난 뒤에 되돌려 주세요').because(
        'moda_working',
      );
    await this.link.ask<{ done: boolean }>(actor, hubId, dir, { op: 'discard', paths });
    return this.query.changes(actor, { hubId, dir, since: null });
  }
}
