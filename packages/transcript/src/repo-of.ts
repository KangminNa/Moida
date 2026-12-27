import { readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

/**
 * 폴더의 git 저장소 (docs/세션.md 12장): origin 주소를 github.com/주인/이름 꼴로. 컴퓨터마다 폴더가 달라도 같은 값이다.
 * git을 띄우지 않고 .git/config만 읽는다. 주소의 로그인 정보(사용자 · 토큰)는 버린다. 모르면 null
 */
// biome-ignore lint/complexity/noStaticOnlyClass: 폴더 → 저장소 규칙 한 곳
export class RepoOf {
  private static readonly DEPTH = 40;
  private static readonly SHAPE = /^[a-z0-9.-]+(\/[\w.~-]+){2,}$/;
  private static readonly MAX = 200;

  static folder(cwd: string | null): string | null {
    if (!cwd) return null;
    let at = cwd;
    for (let i = 0; i < RepoOf.DEPTH; i++) {
      const config = RepoOf.configOf(join(at, '.git'));
      if (config !== null) return RepoOf.origin(config);
      const up = dirname(at);
      if (up === at) return null;
      at = up;
    }
    return null;
  }

  /** git@host:a/b.git · ssh://git@host:22/a/b · https://user:token@host/a/b.git → host/a/b */
  static address(url: string): string | null {
    const text = url.trim();
    const web = /^(?:https?|ssh|git):\/\/(?:[^/@]*@)?([^/:]+)(?::\d+)?\/(.+)$/i.exec(text);
    const scp = web ?? /^(?:[^/@:]+@)?([^/:@\\]{2,}):(?!\/\/)(.+)$/.exec(text);
    if (!scp) return null;
    const path = (scp[2] as string).replace(/[?#].*$/, '').replace(/^\/+|\/+$/g, '');
    const name = `${(scp[1] as string).toLowerCase()}/${path.replace(/\.git$/i, '')}`;
    // GitHub는 대소문자를 가리지 않는다
    const repo = name.startsWith('github.com/') ? name.toLowerCase() : name;
    return repo.length <= RepoOf.MAX && RepoOf.SHAPE.test(repo) ? repo : null;
  }

  private static origin(config: string): string | null {
    let here = false;
    for (const line of config.split('\n')) {
      const section = /^\s*\[(.*)\]/.exec(line);
      if (section) here = /^remote\s+"origin"$/.test((section[1] as string).trim());
      const url = here ? /^\s*url\s*=\s*(.+?)\s*$/.exec(line) : null;
      if (url) return RepoOf.address(url[1] as string);
    }
    return null;
  }

  /** .git이 폴더면 그 config, 파일이면(작업 트리 · 하위 모듈) 가리키는 곳의 config */
  private static configOf(git: string): string | null {
    try {
      if (statSync(git).isDirectory()) return readFileSync(join(git, 'config'), 'utf8');
      const to = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(git, 'utf8'));
      if (!to) return null;
      const dir = resolve(dirname(git), to[1] as string);
      return readFileSync(join(RepoOf.common(dir), 'config'), 'utf8');
    } catch {
      return null;
    }
  }

  private static common(dir: string): string {
    try {
      return resolve(dir, readFileSync(join(dir, 'commondir'), 'utf8').trim());
    } catch {
      return dir;
    }
  }
}
