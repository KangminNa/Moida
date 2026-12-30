import type { HubStatus } from '../hub-status';

export interface GrantNeeds {
  readonly status: () => HubStatus | null;
  /** 이 컴퓨터의 사람이 앱에서 권한을 준다 */
  readonly give: (hand: 'desktop' | 'files' | 'shell', target: string) => void;
  readonly waitMs?: number;
}

/** 폴더 하나를 허용한 결과 */
export interface FolderGiven {
  /** 서버가 켠 폴더 (서버가 적은 모양 그대로). 켜지 않았으면 null */
  readonly folder: string | null;
  readonly shell: boolean;
}

/** 앱에서 준 권한이 서버에서 켜졌는지까지 본다 (처음 준비 · 가져온 저장소) */
export class FolderGrant {
  private static readonly WAIT_MS = 6_000;

  constructor(private readonly needs: GrantNeeds) {}

  /** 화면 전체 */
  async desktop(): Promise<boolean> {
    return (await this.give('desktop', '')) !== null;
  }

  /** 고른 폴더 안에서는 파일과 명령을 함께 (2026-12-29). 위험한 명령은 그때마다 묻는다. 이미 준 폴더면 다시 주지 않는다 */
  async folder(path: string): Promise<FolderGiven> {
    const [files, shell] = await Promise.all([this.give('files', path), this.give('shell', path)]);
    return { folder: files, shell: shell !== null };
  }

  /** 켜진 대상. 끊겼거나 옛 서버면 오지 않아 null */
  private async give(hand: 'desktop' | 'files' | 'shell', target: string): Promise<string | null> {
    const now = () => (this.needs.status()?.grants ?? []).filter((g) => g.hand === hand);
    const same = (path: string) => FolderGrant.plain(path) === FolderGrant.plain(target);
    const had = now().find((g) => g.mode === 'write' && !g.localOff && same(g.target));
    if (had) return had.target;
    const before = new Set(now().map((g) => g.id));
    this.needs.give(hand, target);
    const until = Date.now() + (this.needs.waitMs ?? FolderGrant.WAIT_MS);
    for (;;) {
      const came = now().find((g) => !before.has(g.id));
      if (came) return came.target;
      if (Date.now() >= until) return null;
      await new Promise((r) => setTimeout(r, 100));
    }
  }

  private static plain(path: string): string {
    return path.replaceAll('\\', '/').replace(/\/+$/, '');
  }
}
