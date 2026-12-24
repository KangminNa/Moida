import { randomBytes } from 'node:crypto';
import { rename, rm, stat } from 'node:fs/promises';
import { dirname } from 'node:path';
import { HandError, type VerbContext } from '../hands';
import { TRANSFER_MAX, type TransferClient } from '../transfers';
import { FilePaths } from './file-paths';
import type { FileUndo } from './file-undo';

// 파일 손의 올리기 · 받기 (H3b, docs/허브.md 8i장). 사람이 맡긴 파일 하나만 옮긴다: 폴더 맞추기는 없다.
//   send{path}: 이 파일을 서버로 (읽기 권한). Moda가 hub_file로 읽거나 hub_file_keep으로 파일 메뉴에 남긴다
//   receive{transfer_id, to, mode}: 서버의 파일(hub_file_offer)을 to에 (쓰기 권한). replace면 원래 파일을 되돌리기에
// 받는 동안은 같은 폴더의 임시 파일(.part)에 쓰고, 다 받아 해시가 맞으면 이름을 바꾼다

type Args = Readonly<Record<string, unknown>>;

export class FileTransfer {
  constructor(
    private readonly client: TransferClient | null,
    private readonly undo: FileUndo,
  ) {}

  async send(real: string, ctx: VerbContext): Promise<unknown> {
    const client = this.need();
    const info = await stat(real);
    if (info.isDirectory()) throw new HandError('not_text', `폴더는 올리지 않아요: ${real}`);
    if (!info.isFile()) throw new HandError('not_found', `파일이 아니에요: ${real}`);
    if (info.size > TRANSFER_MAX)
      throw new HandError('too_large', `100MB보다 커요 (${info.size}바이트): ${real}`);
    const sent = await client.upload(ctx.scriptId, real, FilePaths.baseName(real), ctx.signal);
    return { path: real, ...sent };
  }

  async receive(real: string, args: Args, ctx: VerbContext): Promise<unknown> {
    const client = this.need();
    const id = args.transfer_id;
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id))
      throw new HandError('not_found', 'transfer_id가 없어요');
    const mode = args.mode ?? 'create';
    if (mode !== 'create' && mode !== 'replace')
      throw new HandError('not_found', `모르는 mode예요: ${String(mode)}`);
    const there = await stat(real).catch(() => null);
    if (there?.isDirectory())
      throw new HandError('exists', `폴더예요. 파일 경로를 주세요: ${real}`);
    if (there && mode === 'create') throw new HandError('exists', `이미 있어요: ${real}`);
    const folder = await stat(dirname(real)).catch(() => null);
    if (!folder?.isDirectory()) throw new HandError('not_found', `폴더가 없어요: ${dirname(real)}`);
    const part = `${real}.${randomBytes(4).toString('hex')}.part`;
    const size = await client.download(id, part, ctx.signal);
    try {
      if (!(await FilePaths.same(real)))
        throw new HandError('out_of_scope', `받는 사이 폴더가 다른 곳을 가리켜요: ${real}`);
      const undo = there ? await this.undo.keep(real) : undefined;
      await rename(part, real);
      return { path: real, bytes: size, ...(undo ? { undo } : {}) };
    } finally {
      await rm(part, { force: true });
    }
  }

  private need(): TransferClient {
    if (!this.client) throw new HandError('no_hand', '서버와 파일을 주고받을 길이 없어요');
    return this.client;
  }
}
