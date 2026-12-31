import { existsSync } from 'node:fs';
import { SourceMap } from 'node:module';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { realPath } from '../files/real-path';
import type { CallFrame, Json, Stack } from './cdp-shapes';
import type { Place } from './problem';

// 브라우저가 돌린 코드의 자리를 저장소의 파일과 줄로 (docs/허브.md 5d-10장). 개발 서버가 주는 소스맵을 Node의 것으로 읽는다.
// 소스맵과 주소는 페이지가 준 값이다: 저장소 안에 실제로 있는 파일일 때만 믿고, 소스맵은 그 개발 서버에서만 받는다

const MAP_MAX = 20 * 1024 * 1024;
const MAP_MS = 5000;
const PLACES_MAX = 5;
/** 만들어진 것 · 받은 것은 고칠 코드가 아니다 */
const BUILT =
  /(^|[\\/])(node_modules|\.next|\.svelte-kit|\.nuxt|\.output|dist|build|\.vite)([\\/]|$)/;

interface Script {
  readonly url: string;
  readonly map: string;
}

/** 이 폴더가 든 git 저장소의 맨 위. 없으면 그 폴더 */
function repoOf(folder: string): string {
  for (let at = folder; ; at = dirname(at)) {
    if (existsSync(join(at, '.git'))) return at;
    if (dirname(at) === at) return folder;
  }
}

export class SourceFinder {
  private readonly scripts = new Map<string, Script>();
  private readonly maps = new Map<string, Promise<SourceMap | null>>();
  readonly root: string;

  constructor(
    private readonly cwd: string,
    private readonly origin: string,
  ) {
    this.root = realPath(repoOf(cwd));
  }

  /** Debugger.scriptParsed */
  parsed(p: Json): void {
    this.scripts.set(String(p.scriptId), {
      url: String(p.url ?? ''),
      map: typeof p.sourceMapURL === 'string' ? p.sourceMapURL : '',
    });
  }

  /** 가까운 자리부터. 저장소의 코드만 */
  async places(stack: Stack | undefined): Promise<Place[]> {
    const out: Place[] = [];
    for (let s = stack; s && out.length < PLACES_MAX; s = s.parent)
      for (const frame of s.callFrames) {
        const place = await this.place(frame);
        if (place && !out.some((p) => p.file === place.file && p.line === place.line))
          out.push(place);
        if (out.length >= PLACES_MAX) break;
      }
    return out;
  }

  /** 주소나 소스맵에 적힌 이름이 가리키는 파일. 저장소 밖 · 없는 파일이면 null */
  file(said: string, base = this.origin): string | null {
    const path = SourceFinder.pathOf(said, base);
    if (!path) return null;
    const tail = path.replace(/^\/+/, '');
    const tries = isAbsolute(path) ? [path, join(this.cwd, tail)] : [join(this.cwd, tail)];
    for (const at of [...tries, join(this.root, tail)]) {
      if (!existsSync(at)) continue;
      const real = realPath(at);
      const inner = relative(this.root, real);
      if (inner && !inner.startsWith(`..${sep}`) && !isAbsolute(inner) && !BUILT.test(inner))
        return real;
    }
    return null;
  }

  private async place(frame: CallFrame): Promise<Place | null> {
    const script = this.scripts.get(frame.scriptId);
    if (!script?.url) return null;
    const map = script.map ? await this.mapOf(script) : null;
    if (!map) {
      const file = this.file(script.url);
      return file ? { file, line: frame.lineNumber + 1 } : null;
    }
    const at = map.findEntry(frame.lineNumber, frame.columnNumber);
    if (!('originalSource' in at) || !at.originalSource) return null;
    const file = this.file(at.originalSource, script.url);
    return file ? { file, line: at.originalLine + 1 } : null;
  }

  /** file:// · webpack://이름/./src/a.ts · turbopack:///[project]/src/a.ts · /@fs/절대 경로 · 상대 경로 */
  private static pathOf(said: string, base: string): string | null {
    try {
      if (said.startsWith('file://')) return fileURLToPath(said.replace(/[?#].*$/, ''));
      const url = isAbsolute(said) && sep === '\\' ? null : new URL(said, base);
      const path = url ? decodeURIComponent(url.pathname) : said;
      const fs = /^\/@fs(\/.*)$/.exec(path)?.[1];
      if (fs) return sep === '\\' ? fs.slice(1) : fs;
      return path.replace(/^\/?\[project\]/, '').replace(/^\/\(.+?\)\//, '/');
    } catch {
      return null;
    }
  }

  private mapOf(script: Script): Promise<SourceMap | null> {
    const key = `${script.url}\n${script.map.slice(0, 200)}\n${script.map.length}`;
    const known = this.maps.get(key);
    if (known) return known;
    const made = this.read(script).catch(() => null);
    this.maps.set(key, made);
    return made;
  }

  private async read({ url, map }: Script): Promise<SourceMap | null> {
    let text: string;
    if (map.startsWith('data:')) {
      const [head = '', body = ''] = [
        map.slice(0, map.indexOf(',')),
        map.slice(map.indexOf(',') + 1),
      ];
      text = head.includes('base64')
        ? Buffer.from(body, 'base64').toString('utf8')
        : decodeURIComponent(body);
    } else {
      const at = new URL(map, url);
      if (at.origin !== this.origin) return null;
      const res = await fetch(at, { redirect: 'error', signal: AbortSignal.timeout(MAP_MS) });
      if (!res.ok || Number(res.headers.get('content-length')) > MAP_MAX) return null;
      text = await res.text();
    }
    return text.length > MAP_MAX ? null : new SourceMap(JSON.parse(text));
  }
}
