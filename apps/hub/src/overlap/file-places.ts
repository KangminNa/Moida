import { createHash, randomBytes } from 'node:crypto';
import { realpath } from 'node:fs/promises';
import { basename, dirname, resolve } from 'node:path';
import { FilePaths } from '../files/file-paths';
import type { Git } from '../workspace/git';
import { RepoRemote } from '../workspace/repo-remote';

/** 폴더가 든 저장소. 이 컴퓨터의 전체 경로는 없다 */
export interface FolderPlace {
  /** 원격의 호스트/이름. 원격이 없으면 이 컴퓨터에서만 통하는 표시 local:… */
  readonly repo: string;
  /** 어느 작업 폴더(원본 · 사본)인가. 되돌릴 수 없는 표시 */
  readonly tree: string;
  /** 저장소의 맨 위에서 이 폴더까지 (맨 위면 빈 글자, 아니면 /로 끝난다) */
  readonly prefix: string;
}

export interface FilePlace {
  readonly repo: string;
  readonly tree: string;
  /** 저장소 안의 경로 */
  readonly path: string;
}

// 고친 파일의 전체 경로를 "저장소 + 저장소 안의 경로"로 바꾼다 (docs/허브.md 5p-6): 폴더 자리가 다른 두 컴퓨터에서 같은 파일을 알아본다.
// 비밀 파일 · git이 무시하는 파일 · 저장소가 아닌 폴더의 파일은 null이다
export class FilePlaces {
  private static readonly KEEP_MS = 5 * 60_000;
  private static readonly MAX = 500;
  /** 서버에 알리는 경로의 길이 (protocol.v1의 edits) */
  private static readonly PATH_MAX = 500;
  /** 서버가 받는 모양 (HubDirectInput). 맞지 않는 주소면 이 컴퓨터에서만 견준다 */
  private static readonly REMOTE = /^[^\s/@]+\/[^\s@]+$/;
  private readonly salt = randomBytes(16).toString('hex');
  private readonly folders = new Map<string, { at: number; place: Promise<FolderPlace | null> }>();

  constructor(private readonly git: Pick<Git, 'ask'>) {}

  folder(dir: string): Promise<FolderPlace | null> {
    const known = this.folders.get(dir);
    if (known && Date.now() - known.at < FilePlaces.KEEP_MS) return known.place;
    if (this.folders.size >= FilePlaces.MAX) this.folders.clear();
    // git이 없는 컴퓨터 · 지운 폴더도 모르는 것으로
    const place = this.read(dir).catch(() => null);
    this.folders.set(dir, { at: Date.now(), place });
    return place;
  }

  async file(path: string): Promise<FilePlace | null> {
    if (FilePaths.secret(path.replace(/\\/g, '/'))) return null;
    const dir = dirname(path);
    const at = await this.folder(dir);
    if (!at) return null;
    const name = basename(path);
    const ignored = await this.git
      .ask(dir, ['check-ignore', '--quiet', '--', name])
      .catch(() => null);
    return ignored === null ? FilePlaces.within(at, name) : null;
  }

  /** 폴더 아래의 상대 경로 하나. 저장소 안의 경로로 보아 비밀이면 null */
  static within({ repo, tree, prefix }: FolderPlace, path: string): FilePlace | null {
    // macOS는 한글 이름을 풀어서 적는다 (NFD)
    const whole = `${prefix}${path}`.normalize('NFC');
    // 서버가 받지 않는 이름 하나 때문에 목록 전체가 거절되지 않게
    if (whole.length > FilePlaces.PATH_MAX || /\\|^[a-z]:/i.test(whole)) return null;
    return FilePaths.secret(whole) ? null : { repo, tree, path: whole };
  }

  private async read(dir: string): Promise<FolderPlace | null> {
    const got = await this.git.ask(dir, [
      'rev-parse',
      '--show-prefix',
      '--show-toplevel',
      '--git-common-dir',
    ]);
    const [prefix, top, common] = (got ?? '').split('\n');
    if (prefix === undefined || !top || !common) return null;
    const remote = (await new RepoRemote(this.git as Git, dir).key())?.toLowerCase();
    const shared = await realpath(resolve(dir, common));
    return {
      repo:
        remote && FilePlaces.REMOTE.test(remote) ? remote : `local:${this.mark('repo', shared)}`,
      tree: this.mark('tree', await realpath(top)),
      prefix,
    };
  }

  private mark(...words: string[]): string {
    return createHash('sha256')
      .update([this.salt, ...words].join('\0'))
      .digest('hex')
      .slice(0, 12);
  }
}
