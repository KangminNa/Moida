import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';

// 컴퓨터를 켜면 Moida도 켜기 (docs/허브.md 8r장). 기본은 꺼짐이고 이 컴퓨터의 앱에서만 바꾼다.
// OS가 정한 자리에 이 로그인의 것 하나만 둔다: Windows는 HKCU의 Run, macOS는 ~/Library/LaunchAgents.
// 앱 창은 띄우지 않는다: 껍데기는 사람이 부를 때까지 트레이에만 있다

export interface StartupView {
  readonly on: boolean;
  /** 이 앱이 켤 수 있나. 개발 실행 · Linux · 설치하지 않고 연 앱은 못 한다 */
  readonly can: boolean;
  readonly error: string | null;
}

/** 명령 하나. 0이 아닌 끝이면 던진다 */
export type RunCommand = (file: string, args: readonly string[]) => Promise<unknown>;

const NAME = 'Moida';
const LABEL = 'kr.ai.moida.hub.startup';
const RUN_KEY = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';

const runCommand: RunCommand = (file, args) =>
  new Promise((done, fail) => {
    const opts = { windowsHide: true, timeout: 10_000 };
    execFile(file, [...args], opts, (error) => (error ? fail(error) : done(null)));
  });

export class Startup {
  private on = false;
  private error: string | null = null;

  constructor(
    /** 껍데기가 알려 준 앱의 실행 파일 (MOIDA_HUB_APP) */
    private readonly exe: string | undefined,
    private readonly changed: (view: StartupView) => void,
    private readonly platform: NodeJS.Platform = process.platform,
    private readonly home = homedir(),
    private readonly run: RunCommand = runCommand,
  ) {}

  view(): StartupView {
    return { on: this.on, can: this.target !== null, error: this.error };
  }

  /** 지금 켜져 있나 OS에 묻는다 */
  async look(): Promise<void> {
    this.on = this.target !== null && (await this.read());
    this.changed(this.view());
  }

  async set(on: boolean): Promise<void> {
    const { target } = this;
    if (target === null) return;
    this.error = null;
    try {
      if (this.platform === 'win32') await this.windows(on, target);
      else this.mac(on, target);
    } catch {
      this.error = '바꾸지 못했어요. 컴퓨터 설정에서 막았는지 봐 주세요';
    }
    await this.look();
  }

  /** 켤 것: Windows는 실행 파일, macOS는 앱 묶음. 설치하지 않고 연 앱(디스크 이미지 · 격리된 자리)은 다음에 없을 수 있다 */
  private get target(): string | null {
    const { exe, platform } = this;
    if (!exe) return null;
    if (platform === 'win32') return exe.includes('"') ? null : exe;
    if (platform !== 'darwin') return null;
    const app = /^(.+\.app)\/Contents\/MacOS\//.exec(exe)?.[1];
    if (!app || app.startsWith('/Volumes/') || app.includes('/AppTranslocation/')) return null;
    return app;
  }

  private get plist(): string {
    return join(this.home, 'Library', 'LaunchAgents', `${LABEL}.plist`);
  }

  private reg(...args: string[]): Promise<unknown> {
    const file = `${process.env.SystemRoot ?? 'C:\\Windows'}\\System32\\reg.exe`;
    return this.run(file, args);
  }

  private read(): Promise<boolean> {
    if (this.platform !== 'win32') return Promise.resolve(existsSync(this.plist));
    return this.reg('query', RUN_KEY, '/v', NAME).then(
      () => true,
      () => false,
    );
  }

  private async windows(on: boolean, exe: string): Promise<void> {
    if (on) await this.reg('add', RUN_KEY, '/v', NAME, '/t', 'REG_SZ', '/d', `"${exe}"`, '/f');
    else if (await this.read()) await this.reg('delete', RUN_KEY, '/v', NAME, '/f');
  }

  /** 다음에 로그인할 때부터 켠다. 지금 불러오면 앱이 한 번 더 뜬다 */
  private mac(on: boolean, app: string): void {
    if (!on) {
      rmSync(this.plist, { force: true });
      return;
    }
    const text = (s: string) =>
      `<string>${s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')}</string>`;
    const body = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>${text(LABEL)}
  <key>ProgramArguments</key>
  <array>${['/usr/bin/open', '-g', app].map(text).join('')}</array>
  <key>RunAtLoad</key><true/>
</dict>
</plist>
`;
    if (existsSync(this.plist) && readFileSync(this.plist, 'utf8') === body) return;
    mkdirSync(dirname(this.plist), { recursive: true });
    writeFileSync(this.plist, body);
  }
}
