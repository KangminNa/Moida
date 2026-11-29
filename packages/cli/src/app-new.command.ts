import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { AppScaffold } from './app-scaffold';
import { CliError, type Terminal } from './terminal';

// moida app new <이름> [--use map,email] [--vite] (docs/스토어.md 15장): 앱 코드 규칙대로 뼈대를 만든다.
// moida.json(붙일 모듈) · design.md 틀 · index.html · tokens.css · moida.js로 데이터를 읽는 예. --vite면 src/와 base './'의 Vite 설정.
// 이름은 앱 주소와 같은 모양(소문자 · 숫자 · -)이고, 그 이름의 빈 폴더가 아니면 만들지 않는다 (있는 코드를 덮지 않는다).
export class AppNewCommand {
  private static readonly NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
  private static readonly MODULE = /^[a-z][a-z0-9-]{0,39}$/;

  constructor(
    private readonly terminal: Terminal,
    private readonly cwd = process.cwd(),
  ) {}

  /** 만든 폴더를 돌려준다 */
  run(name: string, uses: string | null, vite: boolean): string {
    if (!AppNewCommand.NAME.test(name))
      throw new CliError('앱 이름은 소문자 · 숫자 · -로 40자까지예요 (앱 주소와 같은 모양)');
    const modules = (uses ?? '')
      .split(',')
      .map((u) => u.trim())
      .filter(Boolean);
    const bad = modules.find((m) => !AppNewCommand.MODULE.test(m));
    if (bad) throw new CliError(`모듈 이름이 아니에요: ${bad} (플러그인 이름, 예: map · email)`);
    const dir = resolve(this.cwd, name);
    if (existsSync(dir) && readdirSync(dir).length > 0)
      throw new CliError(`${name} 폴더가 비어 있지 않아요`);
    const scaffold = AppScaffold.of(name, [...new Set(modules)], vite);
    for (const [file, text] of scaffold.files) {
      const path = join(dir, file);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
    }
    const t = this.terminal;
    t.done(
      `${name}/ 파일 ${scaffold.files.size}개${modules.length > 0 ? ` · 모듈 ${modules.join(' · ')}` : ''}`,
    );
    t.say('  1. design.md를 채운다 (디자인 조사 → 토큰)');
    if (vite) t.say(`  2. cd ${name} && npm install && npm run build`);
    else t.say('  2. index.html · app.css · app.js를 이 앱에 맞게 고친다');
    t.say(`  3. moida app check ${name} → moida app deploy <앱 주소> ${name}`);
    return dir;
  }
}
