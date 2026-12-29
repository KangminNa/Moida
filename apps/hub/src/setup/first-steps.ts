import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Tool } from '@moida/transcript';
import type { HubStatus } from '../hub-status';
import { pickFolder } from './folder-pick';
import type { SetupStep } from './setup-step';

/** 처음 준비의 화면 (core → 앱 claude의 first) */
export interface FirstView {
  /** 세 단계 화면을 보일 때인가 */
  readonly open: boolean;
  /** 폴더 고르기 창이 떠 있거나 서버의 답을 기다린다 */
  readonly busy: boolean;
  /** 이 컴퓨터에 있는 도구 */
  readonly tools: readonly Tool[];
  readonly error: string | null;
}

export interface FirstNeeds {
  readonly status: () => HubStatus | null;
  /** 이 컴퓨터의 사람이 앱에서 권한을 준다 */
  readonly give: (hand: 'desktop' | 'files' | 'shell', target: string) => void;
  readonly show: () => void;
  readonly found: (tool: 'claude' | 'codex') => boolean;
  readonly pick?: () => Promise<string | null>;
  readonly waitMs?: number;
}

/**
 * 처음 준비의 세 단계 (2026-12-26, docs/허브.md): 연결 → 내 AI → 허락하고 부를 곳 고르기.
 * 앱에서 새로 로그인하면 열리고 [시작하기]를 누르면 닫힌다. 쓰던 앱을 새 버전으로 바꿨을 때는 열지 않는다
 */
export class FirstSteps {
  private static readonly WAIT_MS = 6_000;
  private opened: boolean;
  private busy = false;
  private error: string | null = null;

  constructor(
    private readonly file: string,
    private readonly needs: FirstNeeds,
  ) {
    this.opened = this.read();
  }

  view(): FirstView {
    const tools: Tool[] = [];
    if (this.opened && this.needs.found('claude')) tools.push('claude_code');
    if (this.opened && this.needs.found('codex')) tools.push('codex');
    return { open: this.opened, busy: this.busy, tools, error: this.error };
  }

  /** 새로 로그인했다 */
  begin(): void {
    this.put(true);
  }

  /** 마쳤거나 로그아웃했다 */
  end(): void {
    this.put(false);
  }

  async step(step: SetupStep): Promise<void> {
    if (step.do === 'done') this.end();
    if (this.busy || (step.do !== 'desktop' && step.do !== 'folder')) return;
    this.set(true, null);
    const target = step.do === 'desktop' ? '' : await (this.needs.pick ?? pickFolder)();
    if (target === null) return this.set(false, null);
    const hand = step.do === 'desktop' ? 'desktop' : 'files';
    const before = new Set(this.needs.status()?.grants.map((g) => g.id));
    this.needs.give(hand, target);
    // 고른 폴더 안에서는 명령도 돌린다 (2026-12-29). 위험한 명령은 그때마다 묻는다
    if (hand === 'files') this.needs.give('shell', target);
    if (!(await this.came(hand, before)))
      return this.set(false, '허용하지 못했어요. 웹에서 해 주세요');
    const ran = hand !== 'files' || (await this.came('shell', before));
    this.set(false, ran ? null : '파일만 허용했어요. 명령 실행은 웹에서 해 주세요');
  }

  /** 서버가 켠 새 권한이 왔는가 (끊겼거나 옛 서버면 오지 않는다) */
  private async came(hand: string, before: ReadonlySet<string>): Promise<boolean> {
    const until = Date.now() + (this.needs.waitMs ?? FirstSteps.WAIT_MS);
    for (;;) {
      if (this.needs.status()?.grants.some((g) => g.hand === hand && !before.has(g.id)))
        return true;
      if (Date.now() >= until) return false;
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  private set(busy: boolean, error: string | null): void {
    this.busy = busy;
    this.error = error;
    this.needs.show();
  }

  private put(open: boolean): void {
    this.opened = open;
    this.error = null;
    if (open) {
      mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
      writeFileSync(this.file, JSON.stringify({ open }), { mode: 0o600 });
    } else rmSync(this.file, { force: true });
    this.needs.show();
  }

  private read(): boolean {
    try {
      return (JSON.parse(readFileSync(this.file, 'utf8')) as { open?: unknown }).open === true;
    } catch {
      return false;
    }
  }
}
