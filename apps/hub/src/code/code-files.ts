import { constants } from 'node:fs';
import { lstat, open, readFile, stat } from 'node:fs/promises';
import { FilePaths } from '../files/file-paths';
import { FileWalk } from '../files/file-walk';
import { ObeyedPaths } from '../files/obeyed-paths';
import type { Git } from '../workspace/git';
import { CodeError } from './code-error';
import { type CodeSide, CodeText } from './code-text';

export interface CodeEntry {
  readonly path: string;
  readonly type: 'file' | 'dir' | 'link' | 'other';
  /** 이름만 보이고 열지 않는 파일 */
  readonly secret: boolean;
}

// 폴더 하나 안의 파일 (O3, docs/허브.md 5o): 목록 · 이름으로 찾기 · 읽기 · 저장.
// 경로는 그 폴더에서의 상대 경로이고, 링크를 따라간 실제 자리가 폴더 밖이면 열지 않는다. .git 안도 열지 않는다
// (저장소의 설정 · 훅을 고치면 다음 git이 그 명령을 돌린다)
export class CodeFiles {
  private static readonly FOUND = 100;

  constructor(
    private readonly git: Git,
    /** 링크를 따라간 폴더 경로 */
    readonly dir: string,
  ) {}

  /** 폴더 한 층. path가 비면 맨 위 */
  async list(path: string): Promise<{ entries: CodeEntry[]; more: boolean }> {
    const at = path === '' ? this.dir : await this.locate(path);
    if (!(await stat(at).catch(() => null))?.isDirectory()) throw new CodeError('not_found');
    const { entries, truncated } = await FileWalk.list(at, 1);
    const shown = entries
      .filter((e) => !ObeyedPaths.git(e.path))
      .map((e) => ({
        path: path === '' ? e.path : `${path}/${e.path}`,
        type: e.type,
        secret: e.secure === true,
      }));
    const rank = (e: CodeEntry) => (e.type === 'dir' ? 0 : 1);
    return { entries: shown.sort((a, b) => rank(a) - rank(b)), more: truncated };
  }

  /** 이름에 이 글자가 든 파일. 저장소면 무시하는 파일은 빼고 (git의 목록), 이름이 맞는 것부터 */
  async find(text: string): Promise<{ entries: CodeEntry[]; more: boolean }> {
    // macOS는 한글 이름을 풀어서 적는다 (NFD): 양쪽을 같은 모양으로 견준다
    const flat = (s: string) => s.normalize('NFC').toLowerCase();
    const want = flat(text);
    const listed = await this.git
      .ask(this.dir, ['ls-files', '-z', '--cached', '--others', '--exclude-standard'])
      .catch(() => null);
    const walked =
      listed === null
        ? await FileWalk.find(this.dir, null, null, 5000, AbortSignal.timeout(5000))
        : null;
    const paths = walked ? walked.matches.map((m) => m.path) : (listed ?? '').split('\0');
    const found = [...new Set(paths)].filter((p) => p !== '' && flat(p).includes(want));
    const inName = (p: string) => (flat(FilePaths.baseName(p)).includes(want) ? 0 : 1);
    found.sort((a, b) => inName(a) - inName(b) || a.length - b.length || a.localeCompare(b));
    return {
      entries: found.slice(0, CodeFiles.FOUND).map((path) => ({
        path,
        type: 'file',
        secret: FilePaths.secret(path),
      })),
      more: found.length > CodeFiles.FOUND || walked?.truncated === true,
    };
  }

  /** 지금 디스크의 내용 */
  async read(path: string): Promise<CodeSide> {
    const at = await this.locate(path).catch((error) => {
      if (error instanceof CodeError) return error;
      throw error;
    });
    if (at instanceof CodeError) return CodeText.none(at.code);
    const info = await stat(at).catch(() => null);
    if (!info) return CodeText.none('missing');
    if (!info.isFile()) return CodeText.none('not_file');
    if (info.size > CodeText.MAX) return CodeText.none('too_large');
    return CodeText.side(await readFile(at));
  }

  /** 본 내용(sha)이 그대로일 때만 저장한다. 그사이 바뀌었으면 file_changed */
  async save(path: string, sha: string, text: string): Promise<CodeSide> {
    const at = await this.locate(path);
    const now = await this.read(path);
    if (now.why === 'missing') throw new CodeError('file_changed');
    if (now.why !== null) throw new CodeError(now.why);
    if (now.sha !== sha) throw new CodeError('file_changed');
    const bytes = Buffer.from(CodeText.keepBreaks(now.text ?? '', text), 'utf8');
    if (bytes.length > CodeText.MAX) throw new CodeError('too_large');
    const next = CodeText.side(bytes);
    if (next.text === null) throw new CodeError('not_text');
    // 있는 파일에만 쓴다 (O_CREAT 없이): 그사이 지운 파일을 되살리지 않고 실행 권한도 그대로 남는다
    const file = await open(at, constants.O_RDWR).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') throw new CodeError('file_changed');
      throw error;
    });
    try {
      if (CodeText.sha(await file.readFile()) !== sha) throw new CodeError('file_changed');
      await file.write(bytes, 0, bytes.length, 0);
      await file.truncate(bytes.length);
    } finally {
      await file.close();
    }
    return next;
  }

  /** 상대 경로의 실제 자리. 폴더 밖 · 비밀 파일 · .git 안이면 까닭과 함께 멈춘다 */
  async locate(path: string): Promise<string> {
    const parts = path.split('/');
    const odd = parts.some((p) => p === '' || p === '.' || p === '..') || path.includes('\0');
    if (odd || (process.platform === 'win32' && /[:\\]/.test(path)))
      throw new CodeError('not_found');
    const real = await FilePaths.real(`${this.dir}/${path}`);
    const inside = this.dir === '/' ? '/' : `${this.dir}/`;
    if (!real.startsWith(inside)) throw new CodeError('not_file');
    if (ObeyedPaths.git(path) || ObeyedPaths.git(real.slice(inside.length)))
      throw new CodeError('not_found');
    if (FilePaths.secret(`${this.dir}/${path}`) || FilePaths.secret(real))
      throw new CodeError('secret_file');
    return real;
  }

  /** 링크도 폴더도 아닌 보통 파일인가. 없으면 null */
  async plain(path: string): Promise<boolean | null> {
    const info = await lstat(`${this.dir}/${path}`).catch(() => null);
    return info ? info.isFile() : null;
  }
}
