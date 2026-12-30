import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { Tool } from '@moida/transcript';
import { FolderGrant, type GrantNeeds } from './folder-grant';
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

export interface FirstNeeds extends GrantNeeds {
  readonly show: () => void;
  readonly found: (tool: 'claude' | 'codex') => boolean;
  readonly pick?: () => Promise<string | null>;
}

/**
 * 처음 준비의 세 단계 (2026-12-26, docs/허브.md): 연결 → 내 AI → 허락하고 부를 곳 고르기.
 * 앱에서 새로 로그인하면 열리고 [시작하기]를 누르면 닫힌다. 쓰던 앱을 새 버전으로 바꿨을 때는 열지 않는다
 */
export class FirstSteps {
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
    const grant = new FolderGrant(this.needs);
    const failed = '허용하지 못했어요. 웹에서 해 주세요';
    if (step.do === 'desktop') return this.set(false, (await grant.desktop()) ? null : failed);
    const target = await (this.needs.pick ?? pickFolder)();
    if (target === null) return this.set(false, null);
    const { folder, shell } = await grant.folder(target);
    if (folder === null) return this.set(false, failed);
    this.set(false, shell ? null : '파일만 허용했어요. 명령 실행은 웹에서 해 주세요');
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
