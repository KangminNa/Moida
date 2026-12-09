import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';

// 스킬의 스크립트. 이 명령이 함께 넣으므로 여기서 시험한다.

/** 스크립트 하나를 돌린 결과: 종료 코드와 마지막 줄의 JSON */
class ScriptRun {
  constructor(
    readonly code: number,
    readonly stdout: string,
  ) {}

  json(): Record<string, unknown> {
    return JSON.parse(this.stdout.trim().split('\n').pop() ?? '{}') as Record<string, unknown>;
  }
}

let home: string;

before(() => {
  home = mkdtempSync(join(tmpdir(), 'moida-scripts-test-'));
});
after(() => rmSync(home, { recursive: true, force: true }));

// moida-team의 보내기 전 검사 (skills/moida-team/scripts/before-send.mjs). moida connect가 넣은 모양 그대로
// 스킬 폴더에 두고, git 원격이 있는 임시 저장소에서 돌린다.
describe('before-send.mjs: 보내기 전 비밀값 검사 (moida-team)', () => {
  const SKILLS = join(__dirname, '../../../skills');
  let installed: string;
  let repo: string;

  before(() => {
    installed = mkdtempSync(join(home, 'skills-'));
    mkdirSync(join(installed, 'moida-team', 'scripts'), { recursive: true });
    for (const file of ['before-send.mjs', 'secrets.mjs'])
      writeFileSync(
        join(installed, 'moida-team', 'scripts', file),
        readFileSync(join(SKILLS, 'moida-team', 'scripts', file), 'utf8'),
      );
    writeFileSync(
      join(installed, 'moida-team', '.moida.json'),
      JSON.stringify({ site: 'https://blog.example.com' }),
    );
    repo = mkdtempSync(join(home, 'repo-'));
    execFileSync('git', ['init', '-q', repo]);
    execFileSync('git', ['-C', repo, 'remote', 'add', 'origin', 'https://u@GitHub.com/Me/App.git']);
  });

  function send(message: string): ScriptRun {
    try {
      const script = join(installed, 'moida-team', 'scripts', 'before-send.mjs');
      const out = execFileSync('node', [script], {
        cwd: repo,
        input: message,
        encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'pipe'],
      });
      return new ScriptRun(0, out);
    } catch (error) {
      const e = error as { status: number; stdout: string };
      return new ScriptRun(e.status, e.stdout ?? '');
    }
  }

  test('비밀값이 없으면 통과하고, 지금 저장소의 프로젝트와 블로그 주소를 알린다', () => {
    const result = send('## 목표\n가격 비교표\n\n## 배경\nhttps://example.com/rules');
    assert.equal(result.code, 0);
    assert.deepEqual(result.json(), {
      ok: true,
      found: [],
      project: 'github.com/me/app',
      site: 'https://blog.example.com',
    });
  });

  test('토큰 · 키 · 비밀번호가 있으면 종류와 수만 알리고(값은 찍지 않는다) 0이 아닌 코드로 끝난다', () => {
    const token = `ghp_${'b'.repeat(36)}`;
    const result = send(
      `토큰 ${token}\n또 ${token}\npassword=hunter2abc1\nsk-ant-${'x'.repeat(30)}`,
    );
    assert.equal(result.code, 1);
    assert.equal(result.json().ok, false);
    assert.deepEqual(result.json().found, [
      { kind: 'GitHub 토큰', count: 2 },
      { kind: 'Anthropic API 키', count: 1 },
      { kind: '비밀번호·키 값', count: 1 },
    ]);
    assert.equal(result.stdout.includes(token), false);
    assert.equal(result.stdout.includes('hunter2abc1'), false);
  });

  test('Moida 토큰은 서버와 같은 무늬로 본다: 접속 · 갱신 · 기기 · 러너(moida_run_)', () => {
    const tokens = ['at', 'rt', 'dt', 'run'].map((kind) => `moida_${kind}_${'c'.repeat(24)}`);
    const result = send(`토큰들\n${tokens.join('\n')}\nmoida_xx_${'c'.repeat(24)}`);
    assert.equal(result.code, 1);
    assert.deepEqual(result.json().found, [{ kind: 'Moida 토큰', count: 4 }]);
  });
});
