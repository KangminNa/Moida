import { stat } from 'node:fs/promises';
import { FilePaths } from '../files/file-paths';
import { HandError, type VerbContext } from '../hands';
import type { PageItem } from './page-shapes';

// 페이지에 올릴 파일 (docs/허브.md 8n-4장). 페이지의 글이 다른 파일을 올리게 하지 못하도록 할 일에 경로가 그대로 적힌 것만 받는다.
// 그 폴더의 파일 읽기 권한이 있어야 하고, 비밀 파일은 올리지 않으며, 넣기 전에 늘 파일과 사이트를 보여 주고 사람에게 묻는다

export class PageFiles {
  constructor(
    private readonly ctx: VerbContext,
    /** Moda가 맡긴 할 일의 글 */
    private readonly said: string,
    private readonly paths = new FilePaths(),
  ) {}

  /** 올려도 되는 실제 경로들. 하나라도 안 되면 까닭을 던진다 */
  async checked(list: readonly string[]): Promise<readonly string[]> {
    const said = this.said.replace(/\\/g, '/');
    const read: VerbContext = {
      ...this.ctx,
      allows: (path) => this.ctx.file?.(path) ?? false,
    };
    const out: string[] = [];
    for (const raw of list) {
      if (!said.includes(raw.replace(/\\/g, '/')))
        throw new HandError('not_found', `할 일에 적힌 파일만 올립니다: ${raw}`);
      const path = await this.paths.check(raw, read, 'read', 'files').catch((error) => {
        if (!(error instanceof HandError) || error.code !== 'out_of_scope') throw error;
        // 까닭이 그대로 Moda에게 간다: 무엇을 켜면 되는지 적는다
        throw new HandError(
          'out_of_scope',
          `그 폴더의 파일 읽기 권한이 없어 올리지 못합니다: ${raw}. 앱의 권한에서 폴더를 허락해야 합니다`,
        );
      });
      const at = await stat(path).catch(() => null);
      if (!at?.isFile()) throw new HandError('not_found', `파일이 없습니다: ${raw}`);
      out.push(path);
    }
    return out;
  }

  async ask(files: readonly string[], url: string, item: PageItem): Promise<void> {
    const names = PageFiles.names(files);
    const site = URL.parse(url)?.host || url;
    const what = `"${names}" 파일을 ${site}에 올리기`;
    const detail = {
      title: '이 파일을 올릴까요?',
      fields: [
        { label: '파일', value: files.join('\n') },
        { label: '사이트', value: site },
        ...(item.name ? [{ label: '넣을 곳', value: item.name }] : []),
      ],
    };
    if (!(await this.ctx.ask(what, detail)))
      throw new HandError('declined', `"${names}" 올리기를 거절했어요`);
    this.ctx.signal.throwIfAborted();
  }

  static names(files: readonly string[]): string {
    return files.map(FilePaths.baseName).join(', ');
  }
}
