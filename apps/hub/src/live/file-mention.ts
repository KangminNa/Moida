import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Place } from './problem';

const FILES_MAX = 3000;
const SIZE_MAX = 300_000;
const CODE = /\.(tsx?|jsx?|mjs|vue|svelte|astro|html|css|scss|less|mdx?|php|erb|hbs|ejs|py|rb)$/i;
const SKIP = new Set(['node_modules', 'dist', 'build', 'out', 'coverage', 'vendor', 'target']);

/**
 * 그 이름을 적어 둔 코드의 줄. 그림 · 글꼴처럼 누가 불렀는지 브라우저가 모르는 요청에 쓴다 (docs/허브.md 5d-10장).
 * 둘 넘게 나오면 어느 것인지 모르므로 앞의 둘만
 */
export async function mentions(folder: string, name: string): Promise<Place[]> {
  if (name.length < 4) return [];
  const found: Place[] = [];
  const dirs = [folder];
  let seen = 0;
  for (let dir = dirs.shift(); dir && seen < FILES_MAX && found.length < 2; dir = dirs.shift())
    for (const e of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (e.isDirectory() && !e.name.startsWith('.') && !SKIP.has(e.name))
        dirs.push(join(dir, e.name));
      if (!e.isFile() || !CODE.test(e.name) || ++seen > FILES_MAX) continue;
      const file = join(dir, e.name);
      if ((await stat(file)).size > SIZE_MAX) continue;
      const at = (await readFile(file, 'utf8')).split('\n').findIndex((l) => l.includes(name));
      if (at >= 0) found.push({ file, line: at + 1 });
    }
  return found.slice(0, 2);
}
