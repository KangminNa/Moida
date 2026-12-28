import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { SecretScrubber } from '@moida/secrets';

/** 앱 화면의 최근에 시킨 말 (core → 앱 asks) */
export interface RecentView {
  readonly items: readonly string[];
}

/**
 * 최근에 시킨 말 (docs/허브.md 5p-5장). 빠른 입력에서 골라 다시 쓴다. 이 컴퓨터의 파일에만 두고 로그아웃하면 지운다.
 * 긴 글(붙여 넣은 것)과 비밀값이 든 말은 남기지 않는다
 */
export class RecentAsks {
  static readonly MAX = 12;
  static readonly TEXT_MAX = 200;
  private readonly path: string;
  private readonly scrubber = new SecretScrubber();
  private items: readonly string[];

  constructor(
    hubHome: string,
    private readonly changed: (view: RecentView) => void,
  ) {
    this.path = join(hubHome, 'hub-asks.json');
    this.items = this.saved();
    this.show();
  }

  add(raw: string): void {
    const text = raw.trim();
    if (!text || text.length > RecentAsks.TEXT_MAX || this.scrubber.scrub(text) !== text) return;
    this.items = [text, ...this.items.filter((t) => t !== text)].slice(0, RecentAsks.MAX);
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(this.path, JSON.stringify(this.items), { mode: 0o600 });
    this.show();
  }

  clear(): void {
    this.items = [];
    rmSync(this.path, { force: true });
    this.show();
  }

  private show(): void {
    this.changed({ items: this.items });
  }

  private saved(): readonly string[] {
    try {
      const got: unknown = JSON.parse(readFileSync(this.path, 'utf8'));
      return Array.isArray(got)
        ? got.filter((t) => typeof t === 'string').slice(0, RecentAsks.MAX)
        : [];
    } catch {
      return [];
    }
  }
}
