import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { AppCodeBase } from './app-code-base';
import { AppCodeCheck, AppCodeEntry } from './app-code-check';
import { AppRulesCheck } from './app-rules-check';

const file = (name: string, text: string | null, size = text?.length ?? 10) =>
  new AppCodeEntry(name, size, text);
const page = (body: string) =>
  `<!doctype html><html><head><meta name="viewport" content="width=device-width"></head><body>${body}</body></html>`;
const tokens = file('tokens.css', ':root { --bg: #fff; }');
const base = (files: AppCodeEntry[]): AppCodeBase =>
  ({
    kind: 'plain',
    files: files.map((f) => ({ name: f.name, size: f.size, text: f.text })),
  }) as unknown as AppCodeBase;
const rules = (checks: readonly { name: string; ok: boolean; how: string; tail: string }[]) =>
  checks.find((c) => c.name === AppRulesCheck.NAME);

// 앱 코드 규칙 (skills/moida-make/references/app-rules.md): 서버 · CLI와 같은 app-check.cjs를 쓴다
describe('AppRulesCheck: 앱 코드 규칙', () => {
  test('오류(절대 주소 · 서버 API · hosts 밖 스크립트 · 추적 코드)는 떨어지고 일을 실패로 끝낸다', () => {
    const made = [
      file('index.html', page('<script src="/assets/app.js"></script>')),
      file('assets/app.js', "fetch('/api/posts'); import('https://cdn.example.com/x.js')"),
      file('extra.html', page('<script src="https://www.googletagmanager.com/gtm.js"></script>')),
      tokens,
      file('design.md', '# 디자인'),
    ];
    const checks = AppCodeCheck.checks(base([]), made);
    const found = rules(checks);
    assert.equal(found?.ok, false);
    assert.match(found?.tail ?? '', /\/로 시작하는 주소예요: \/assets\/app\.js/);
    assert.match(found?.tail ?? '', /서버 API를 직접 부르지 않아요/);
    assert.match(found?.tail ?? '', /hosts에 없는 바깥 파일이에요: cdn\.example\.com/);
    assert.match(found?.tail ?? '', /추적 · 광고 코드는 넣지 않아요: googletagmanager\.com/);
    assert.equal(AppCodeCheck.fatal(checks)?.name, AppRulesCheck.NAME);
  });

  test('경고(토큰 밖 색 · alt · viewport)는 통과하되 수를 적고, hosts에 적은 바깥 스크립트는 된다', () => {
    const made = [
      file(
        'index.html',
        '<html><body><img src="a.png"><script src="https://cdn.example.com/x.js"></script></body></html>',
      ),
      file('app.css', 'body { color: #333; background: var(--bg); }'),
      tokens,
      file('moida.json', '{"moida":1,"hosts":["cdn.example.com"]}'),
      file('design.md', '# 디자인'),
    ];
    const found = rules(AppCodeCheck.checks(base([]), made));
    assert.equal(found?.ok, true);
    assert.equal(found?.how, '경고 3개');
  });

  test('앞 버전의 파일은 다시 따지지 않는다 (낸 파일만), app.zip은 묶음 전체를 본다', () => {
    const old = file('old.html', page('<a href="/store">모두</a>'));
    const before = base([
      old,
      file('index.html', page('<p>앱</p>')),
      tokens,
      file('design.md', '#'),
    ]);
    assert.equal(
      rules(AppCodeCheck.checks(before, [file('about.html', page('<p>소개</p>'))]))?.ok,
      true,
    );
    const inside = [old, file('index.html', page('<p>앱</p>')), tokens, file('design.md', '#')];
    assert.equal(rules(AppCodeCheck.packed(before, inside))?.ok, false);
  });

  test('앱 함수(functions/)에는 화면 규칙을 대지 않는다 (함수 칸에서 돈다, docs/앱함수.md)', () => {
    const made = [
      file('index.html', page('<p>앱</p>')),
      file('functions/lib/pay.js', "fetch('https://api.toss.im/v1/payments')"),
      tokens,
      file('design.md', '#'),
    ];
    assert.equal(rules(AppCodeCheck.checks(base([]), made))?.ok, true);
  });
});
