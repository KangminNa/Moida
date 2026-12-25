import { randomBytes } from 'node:crypto';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { MaskHook } from '@moida/secrets';
import { HookFiles } from './hook-files';
import { ToolHook } from './tool-hook';

/** 앱 세션 탭의 "Claude Code 비밀값 가리기" (core → 앱 mask) */
export interface MaskView {
  readonly on: boolean;
  readonly error: string | null;
}

/**
 * 사람이 직접 쓰는 Claude Code에도 비밀값 가리기를 넣는 스위치 (docs/비밀가리기.md). 기본은 꺼짐이고 앱에서 누를 때만 바뀐다.
 * Claude Code의 사용자 설정에 훅 둘(결과 가리기 · 이름표를 쓰는 것 막기)을 넣고 뺀다. 이 컴퓨터 안에서만 돌아 로그인과 상관없다.
 * 켜져 있는지는 설정에 훅이 있는지로 본다: 사람이 손으로 뺐으면 꺼진 것이다. Codex는 결과를 바꾸는 훅을 확인하지 못해 넣지 않는다
 */
export class MaskSwitch {
  private static readonly NAME = 'moida-mask';
  private error: string | null = null;

  constructor(
    private readonly hubHome: string,
    private readonly changed: (view: MaskView) => void,
    private readonly files = new HookFiles(
      hubHome,
      join(__dirname, '../../hooks', `${MaskSwitch.NAME}.mjs`),
      undefined,
      undefined,
      undefined,
      MaskSwitch.NAME,
    ),
    private readonly hooks: readonly ToolHook[] = [
      { event: 'PreToolUse', matcher: MaskHook.WRITES },
      { event: 'PostToolUse', matcher: '*' },
    ].map(
      (at) =>
        new ToolHook('claude_code', files.bin, undefined, undefined, undefined, {
          name: MaskSwitch.NAME,
          ...at,
        }),
    ),
  ) {}

  /** 앱을 켤 때: 켜져 있으면 앱의 지금 자리로 파일을 다시 쓴다 */
  open(): void {
    if (this.on) this.attempt(() => this.write());
    this.changed(this.view());
  }

  set(on: boolean): void {
    this.error = null;
    this.attempt(() => {
      if (on) {
        this.write();
        for (const hook of this.hooks) hook.install();
        return;
      }
      for (const hook of this.hooks) hook.remove();
      this.files.remove();
      rmSync(this.place, { force: true });
    });
    this.changed(this.view());
  }

  view(): MaskView {
    return { on: this.on, error: this.error };
  }

  private get on(): boolean {
    return this.hooks.every((hook) => hook.has());
  }

  private get place(): string {
    return join(this.hubHome, 'bin', `${MaskSwitch.NAME}.json`);
  }

  private write(): void {
    this.files.write();
    const body = JSON.stringify({ main: MaskHook.script, key: this.key() });
    writeFileSync(`${this.place}.tmp`, body, { mode: 0o600 });
    renameSync(`${this.place}.tmp`, this.place);
  }

  /** 이름표의 열쇠. 끄기 전까지 같은 것을 써서 이어 쓰는 세션의 이름표가 그대로다 */
  private key(): string {
    try {
      const { key } = JSON.parse(readFileSync(this.place, 'utf8')) as { key?: unknown };
      if (typeof key === 'string' && key.length >= 32) return key;
    } catch {}
    return randomBytes(16).toString('hex');
  }

  private attempt(work: () => void): void {
    try {
      work();
    } catch (error) {
      this.error = (error as Error).message;
    }
  }
}
