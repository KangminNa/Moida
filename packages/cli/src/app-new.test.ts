import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, test } from 'node:test';
import { AppCheckCommand } from './app-check.command';
import { AppNewCommand } from './app-new.command';
import { CliError, Terminal } from './terminal';

class FakeTerminal extends Terminal {
  readonly lines: string[] = [];

  override say(line = ''): void {
    this.lines.push(line);
  }
}

// moida app new · check (docs/스토어.md 15장): 뼈대는 규칙대로라 바로 검사를 지나고, 어긋난 코드는 오류 목록과 함께 거절한다.
// 검사는 서버 · 러너와 같은 packages/app-rules/app-check.cjs다
describe('moida app new · check', () => {
  let dir: string;
  let terminal: FakeTerminal;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'moida-app-'));
    terminal = new FakeTerminal(true);
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test('뼈대: moida.json의 모듈 · design.md · tokens.css · moida.js 쓰는 예, 그대로 검사를 지난다', () => {
    const made = new AppNewCommand(terminal, dir).run('shop', 'map,email', false);
    const manifest = JSON.parse(readFileSync(join(made, 'moida.json'), 'utf8'));
    assert.deepEqual(manifest, { moida: 1, render: 'static', modules: { map: {}, email: {} } });
    const html = readFileSync(join(made, 'index.html'), 'utf8');
    assert.match(html, /<script src="_\/moida\.js"><\/script>/);
    assert.match(html, /href="tokens\.css"/);
    const js = readFileSync(join(made, 'app.js'), 'utf8');
    assert.match(js, /moida\.mail\.subscribe/);
    assert.match(js, /moida\.map\.create/);
    assert.equal(new AppCheckCommand(terminal).run(made), made);
    assert.deepEqual(
      terminal.lines.filter((l) => l.includes('오류')),
      [],
    );
    // 있는 코드를 덮지 않는다
    assert.throws(
      () => new AppNewCommand(terminal, dir).run('shop', null, false),
      /비어 있지 않아요/,
    );
    assert.throws(() => new AppNewCommand(terminal, dir).run('Shop!', null, false), CliError);
    assert.throws(() => new AppNewCommand(terminal, dir).run('a', 'Map', false), /모듈 이름/);
  });

  test("--vite: base './' 설정 · src/, 검사는 빌드한 dist/를 본다", () => {
    const made = new AppNewCommand(terminal, dir).run('brand', null, true);
    assert.match(readFileSync(join(made, 'vite.config.js'), 'utf8'), /base: '\.\/'/);
    assert.match(readFileSync(join(made, 'src/main.js'), 'utf8'), /import '\.\/tokens\.css'/);
    assert.match(readFileSync(join(made, 'package.json'), 'utf8'), /"vite": "\d+\.\d+\.\d+"/);
    // 앱 저장소의 CI (Moida 2 S2): 빌드 · 검사 · Playwright Test · 비밀값 검사
    const ci = readFileSync(join(made, '.forgejo/workflows/ci.yml'), 'utf8');
    assert.match(ci, /gitleaks dir/);
    assert.match(ci, /playwright:v\d+\.\d+\.\d+-noble/);
    assert.match(ci, /npx playwright test/);
    const pkg = JSON.parse(readFileSync(join(made, 'package.json'), 'utf8'));
    assert.equal(
      pkg.devDependencies['@playwright/test'],
      /playwright:v(\d+\.\d+\.\d+)/.exec(ci)?.[1],
      'CI 이미지 판과 테스트 라이브러리 판이 같다',
    );
    assert.match(readFileSync(join(made, 'playwright.config.js'), 'utf8'), /testDir: 'tests'/);
    assert.throws(() => new AppCheckCommand(terminal).run(made), /맞지 않는 곳 1개/);
    assert.match(terminal.lines.join('\n'), /빌드한 폴더\(dist\/\)가 없어요/);
    mkdirSync(join(made, 'dist'));
    writeFileSync(
      join(made, 'dist/index.html'),
      '<!doctype html><html><head><meta name="viewport" content="width=device-width"></head></html>',
    );
    assert.equal(new AppCheckCommand(terminal).run(made), join(made, 'dist'));
  });

  test('오류: 절대 주소 · 서버 API · hosts 밖 스크립트 · 추적 코드, 경고는 지나간다', () => {
    const page = (body: string) =>
      `<html><head><meta name="viewport" content="width=device-width"></head><body>${body}</body></html>`;
    writeFileSync(
      join(dir, 'index.html'),
      page('<img src="/logo.png"><script src="https://cdn.example.com/a.js"></script>'),
    );
    writeFileSync(
      join(dir, 'app.js'),
      "fetch('/api/posts'); gtag('js'); 'https://www.google-analytics.com/analytics.js'",
    );
    assert.throws(() => new AppCheckCommand(terminal).run(dir), /맞지 않는 곳 4개/);
    const out = terminal.lines.join('\n');
    assert.match(out, /\/로 시작하는 주소예요: \/logo\.png/);
    assert.match(out, /hosts에 없는 바깥 파일이에요: cdn\.example\.com/);
    assert.match(out, /서버 API를 직접 부르지 않아요/);
    assert.match(out, /추적 · 광고 코드는 넣지 않아요: google-analytics\.com/);
    // 고치면 경고(alt · design.md)만 남아 지나간다
    writeFileSync(
      join(dir, 'index.html'),
      page('<img src="logo.png"><script src="https://cdn.example.com/a.js"></script>'),
    );
    writeFileSync(join(dir, 'app.js'), 'moida.data("")');
    writeFileSync(join(dir, 'moida.json'), '{"moida":1,"hosts":["cdn.example.com"]}');
    assert.equal(new AppCheckCommand(terminal).run(dir), dir);
    assert.match(terminal.lines.join('\n'), /경고 index\.html: alt 없는 그림 1개/);
  });
});
