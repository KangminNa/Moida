import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { CliCommand, CliFiles } from './cli-command';

class FakeFiles extends CliFiles {
  constructor(private readonly list: Record<string, string>) {
    super();
  }
  override runnable(file: string): boolean {
    return Object.hasOwn(this.list, file);
  }
  override read(file: string): string | null {
    return this.list[file] ?? null;
  }
}

const SHIM = `@ECHO off\r\nGOTO start\r\n:start\r\nSETLOCAL\r\nCALL :find_dp0\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n) ELSE (\r\n  SET "_prog=node"\r\n)\r\nendLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js" %*\r\n`;

describe('CliCommand', () => {
  it('리눅스 · macOS는 PATH의 실행 파일을 그대로 쓴다', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cli-'));
    const file = join(dir, 'claude');
    writeFileSync(file, '#!/bin/sh\n');
    chmodSync(file, 0o755);
    const cli = CliCommand.find('claude', { PATH: dir }, 'linux');
    assert.equal(cli?.bin, file);
    assert.deepEqual(cli?.args(['-p']), ['-p']);
    assert.equal(CliCommand.find('claude', { PATH: '' }, 'linux'), null);
  });

  it('실행 권한이 없으면 없는 것', () => {
    const dir = mkdtempSync(join(tmpdir(), 'cli-'));
    writeFileSync(join(dir, 'claude'), '');
    assert.equal(CliCommand.find('claude', { PATH: dir }, 'linux'), null);
  });

  it('GUI로 뜬 앱의 짧은 PATH 밖 ~/.local/bin도 본다', () => {
    const home = mkdtempSync(join(tmpdir(), 'home-'));
    mkdirSync(join(home, '.local', 'bin'), { recursive: true });
    const file = join(home, '.local', 'bin', 'claude');
    writeFileSync(file, '');
    chmodSync(file, 0o755);
    assert.equal(CliCommand.find('claude', { PATH: '/usr/bin', HOME: home }, 'darwin')?.bin, file);
  });

  it('자식의 PATH 앞에 CLI 폴더와 러너의 node 폴더', () => {
    const cli = new CliCommand('/opt/x/bin/claude', '/opt/x/bin/claude', [], 'darwin');
    assert.equal(
      cli.pathFor('/usr/bin:/opt/x/bin', '/app/node/node'),
      '/opt/x/bin:/app/node:/usr/bin',
    );
  });

  it('Windows: Codex 공식 설치 프로그램의 자리도 본다', () => {
    const file = 'C:\\Local\\Programs\\OpenAI\\Codex\\bin\\codex.exe';
    const env = { Path: '', LOCALAPPDATA: 'C:\\Local' };
    const cli = CliCommand.find('codex', env, 'win32', 'node', new FakeFiles({ [file]: '' }));
    assert.equal(cli?.bin, file);
  });

  it('Windows: npm .cmd 심은 그 JS를 node로 띄운다', () => {
    // npm은 claude(sh) · claude.cmd를 함께 깐다. 확장자 없는 sh 파일은 고르지 않는다
    const files = new FakeFiles({
      'C:\\npm\\claude': '#!/bin/sh',
      'C:\\npm\\claude.cmd': SHIM,
      'C:\\npm\\node_modules\\@anthropic-ai\\claude-code\\cli.js': '',
    });
    const cli = CliCommand.find('claude', { Path: 'C:\\npm' }, 'win32', 'C:\\app\\node.exe', files);
    assert.equal(cli?.bin, 'C:\\app\\node.exe');
    assert.deepEqual(cli?.args(['-p']), [
      'C:\\npm\\node_modules\\@anthropic-ai\\claude-code\\cli.js',
      '-p',
    ]);
    assert.equal(cli?.pathFor('C:\\Windows', 'C:\\app\\node.exe'), 'C:\\npm;C:\\app;C:\\Windows');
  });

  it('Windows: .exe가 먼저, 심이 아닌 .cmd는 쓰지 않는다', () => {
    const only = new FakeFiles({ 'C:\\bin\\codex.cmd': '@echo off\r\nother.exe %*' });
    assert.equal(CliCommand.find('codex', { PATH: 'C:\\bin' }, 'win32', 'node', only), null);
    const both = new FakeFiles({ 'C:\\bin\\codex.cmd': SHIM, 'C:\\bin\\codex.exe': '' });
    assert.equal(
      CliCommand.find('codex', { PATH: 'C:\\bin' }, 'win32', 'node', both)?.bin,
      'C:\\bin\\codex.exe',
    );
  });

  it('Windows: PATH 밖 %USERPROFILE%\\.local\\bin · %APPDATA%\\npm도 본다', () => {
    const files = new FakeFiles({ 'C:\\Users\\a\\.local\\bin\\claude.exe': '' });
    const env = {
      PATH: '',
      USERPROFILE: 'C:\\Users\\a',
      APPDATA: 'C:\\Users\\a\\AppData\\Roaming',
    };
    assert.equal(
      CliCommand.find('claude', env, 'win32', 'node', files)?.bin,
      'C:\\Users\\a\\.local\\bin\\claude.exe',
    );
  });

  it('시스템 환경 변수는 Windows에서만, 대소문자 없이', () => {
    assert.deepEqual(CliCommand.systemEnv({ SystemRoot: 'C:\\Windows' }, 'win32'), {
      SYSTEMROOT: 'C:\\Windows',
    });
    assert.deepEqual(CliCommand.systemEnv({ SYSTEMROOT: 'x' }, 'linux'), {});
  });
});
