import { chmodSync, copyFileSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ToolHook } from './tool-hook';

/**
 * 훅 · MCP가 부르는 파일들 (F1 · F2). 도구의 설정에는 늘 같은 자리(~/.moida/bin/moida-context)만 적고, 앱이 켜질 때마다 그 실행 파일에
 * 지금 앱의 Node 자리를 적는다: 앱을 옮기거나 올려도 설정을 다시 고치지 않고, 앱을 지웠으면 아무 일 없이 끝난다.
 * 앱에 실은 Node로 돌린다 (사용자의 컴퓨터에 Node가 없을 수 있다)
 */
export class HookFiles {
  constructor(
    private readonly hubHome: string,
    /** 앱에 실은 스크립트 (hooks/*.mjs) */
    private readonly script: string,
    private readonly platform: NodeJS.Platform = process.platform,
    private readonly node: string = process.execPath,
    private readonly env: NodeJS.ProcessEnv = process.env,
    /** 실행 파일의 이름. 훅은 moida-context, 지난 세션 찾기 MCP는 moida-past (F2) */
    private readonly name: string = ToolHook.NAME,
  ) {}

  /** 도구의 설정에 적을 실행 파일 */
  get bin(): string {
    return join(this.hubHome, 'bin', this.name + (this.platform === 'win32' ? '.cmd' : ''));
  }

  private get copy(): string {
    return join(this.hubHome, 'bin', `${this.name}.mjs`);
  }

  write(): void {
    mkdirSync(join(this.hubHome, 'bin'), { recursive: true, mode: 0o700 });
    copyFileSync(this.script, `${this.copy}.tmp`);
    renameSync(`${this.copy}.tmp`, this.copy);
    writeFileSync(`${this.bin}.tmp`, this.platform === 'win32' ? this.cmd() : this.sh());
    chmodSync(`${this.bin}.tmp`, 0o755);
    renameSync(`${this.bin}.tmp`, this.bin);
  }

  remove(): void {
    rmSync(this.bin, { force: true });
    rmSync(this.copy, { force: true });
  }

  private sh(): string {
    const q = (path: string) => `'${path.replaceAll("'", "'\\''")}'`;
    return [
      '#!/bin/sh',
      '# Moida 앱이 켜질 때마다 다시 쓴다. 앱이 없으면 아무것도 하지 않는다',
      `node=${q(this.node)}`,
      `[ -x "$node" ] && "$node" ${q(this.copy)} "$1" 2>/dev/null`,
      'exit 0',
      '',
    ].join('\n');
  }

  /** cmd는 배치 파일을 그 나라의 옛 코드 페이지로 읽어 한글 계정 이름이 깨진다: 자리는 환경 변수 · 제 폴더(%~dp0)로 적는다 */
  private cmd(): string {
    const node = ['LOCALAPPDATA', 'ProgramFiles', 'USERPROFILE'].reduce((path, key) => {
      const root = this.env[key];
      return root && path.toLowerCase().startsWith(`${root.toLowerCase()}\\`)
        ? `%${key}%${path.slice(root.length)}`
        : path;
    }, this.node);
    return [
      '@echo off',
      `if exist "${node}" "${node}" "%~dp0${this.name}.mjs" %1 2>nul`,
      'exit /b 0',
      '',
    ].join('\r\n');
  }
}
