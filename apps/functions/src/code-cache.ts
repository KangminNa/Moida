import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

/** 서버에서 함수 코드 파일 하나를 받는다 (해시 · 이번 호출의 토큰). 시험은 바꿔 끼운다 */
export type FetchBlob = (hash: string, token: string) => Promise<Buffer>;

// 앱 함수 코드의 자리 (docs/앱함수.md 3장). 버전마다(코드 파일 목록의 해시) 폴더 하나에 functions/ 아래 파일을 그대로 두고,
// 함수마다 시작 파일(_entry_<함수>.js)을 만든다: 함수 파일과 run.js를 정적으로 실어 Deno가 읽기 권한 없이 싣게.
// 파일 내용은 서버의 해시로 받아 받은 뒤 다시 해시를 맞춰 본다. 다 받으면 이름을 바꿔 한 번에 보이게 한다(.ready).
// 자리는 tmpfs라 다시 뜨면 비고, 처음 호출 때 다시 받는다.
export class CodeCache {
  private readonly preparing = new Map<string, Promise<string>>();

  constructor(
    private readonly root: string,
    /** run.js · sdk.js가 있는 폴더 */
    private readonly runtime: string,
    private readonly fetchBlob: FetchBlob,
  ) {}

  /** import map: 함수 파일의 `import … from 'moida'`가 sdk.js를 가리키게 */
  get importMap(): string {
    return join(this.root, 'import_map.json');
  }

  async start(): Promise<void> {
    await mkdir(this.root, { recursive: true });
    const sdk = pathToFileURL(join(this.runtime, 'sdk.js')).href;
    await writeFile(this.importMap, JSON.stringify({ imports: { moida: sdk } }));
  }

  /** 이 코드의 함수 시작 파일 경로 (없으면 받아서 만든다) */
  async entryOf(
    code: Readonly<Record<string, string>>,
    fn: string,
    file: string,
    token: string,
  ): Promise<string> {
    const dir = await this.versionOf(code, token);
    const entry = join(dir, `_entry_${fn}.js`);
    if (!existsSync(entry)) {
      const run = pathToFileURL(join(this.runtime, 'run.js')).href;
      const source = `import handler from './${file}';\nimport { run } from '${run}';\nawait run(handler);\n`;
      await writeFile(`${entry}.tmp`, source);
      await rename(`${entry}.tmp`, entry);
    }
    return entry;
  }

  static keyOf(code: Readonly<Record<string, string>>): string {
    const listed = Object.entries(code).sort(([a], [b]) => (a < b ? -1 : 1));
    return createHash('sha256').update(JSON.stringify(listed)).digest('hex').slice(0, 32);
  }

  private versionOf(code: Readonly<Record<string, string>>, token: string): Promise<string> {
    const key = CodeCache.keyOf(code);
    const dir = join(this.root, 'v', key);
    if (existsSync(join(dir, '.ready'))) return Promise.resolve(dir);
    let pending = this.preparing.get(key);
    if (!pending) {
      pending = this.fill(dir, code, token).finally(() => this.preparing.delete(key));
      this.preparing.set(key, pending);
    }
    return pending;
  }

  private async fill(
    dir: string,
    code: Readonly<Record<string, string>>,
    token: string,
  ): Promise<string> {
    const work = `${dir}.${process.pid}.${Date.now()}`;
    await rm(work, { recursive: true, force: true });
    try {
      for (const [path, hash] of Object.entries(code)) {
        const bytes = await this.blob(hash, token);
        const target = join(work, path);
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, bytes);
      }
      await writeFile(join(work, '.ready'), '');
      await rm(dir, { recursive: true, force: true });
      await mkdir(dirname(dir), { recursive: true });
      await rename(work, dir);
      return dir;
    } catch (error) {
      await rm(work, { recursive: true, force: true });
      throw error;
    }
  }

  /** 받은 파일은 해시로 따로 둔다: 다음 버전이 같은 파일을 쓰면 다시 받지 않는다 */
  private async blob(hash: string, token: string): Promise<Buffer> {
    const path = join(this.root, 'blobs', hash);
    if (existsSync(path)) return readFile(path);
    const bytes = await this.fetchBlob(hash, token);
    if (createHash('sha256').update(bytes).digest('hex') !== hash)
      throw new Error(`받은 코드의 해시가 맞지 않아요: ${hash}`);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(`${path}.tmp`, bytes);
    await rename(`${path}.tmp`, path);
    return bytes;
  }
}
