// 이 컴퓨터에서 지금 할 수 있는 것 (docs/허브.md 3장). 서버가 보낸 grants와 스크립트의 scope를 둘 다 본다:
// 서버가 맡기기 전에 걸렀어도 허브가 다시 본다 (서버를 믿고 범위 밖을 하지 않는다).
// 사이트는 하위 도메인까지, 폴더는 그 아래까지, 앱은 대소문자 없이 같은 이름. 빈 대상은 그 손 전체

export type Hand = 'browser' | 'files' | 'shell' | 'desktop';
export type Mode = 'read' | 'write';

export interface Grant {
  readonly id: string;
  readonly hand: Hand;
  readonly target: string;
  readonly mode: Mode;
  readonly localOff: boolean;
}

export interface ScriptScope {
  readonly hands: readonly Hand[];
  readonly sites?: readonly string[];
  readonly apps?: readonly string[];
  readonly folders?: readonly string[];
}

/** 저장소의 사본 하나 (O2, docs/허브.md 5n): 원본 폴더의 권한을 그대로 따른다 */
export interface CopyFolder {
  readonly source: string;
  readonly path: string;
}

/** 막힌 까닭 (사건 step.fail의 code) */
/** 그 컴퓨터에서 허용하기를 기다리는 권한 (5z-4장). 꺼져 있어서 Permits에는 넣지 않는다 */
export type GrantWait = Omit<Grant, 'localOff'>;

export type Denial = 'paused' | 'out_of_scope' | 'no_grant' | 'not_shared';

export class Permits {
  constructor(
    readonly paused: boolean,
    private readonly grants: readonly Grant[],
    /** 준비된 사본들. 물을 때마다 지금 것을 본다 */
    private readonly copies: () => readonly CopyFolder[] = () => [],
  ) {}

  /** 권한은 그대로 두고 멈춤만 바꾼 것 */
  pausedAs(paused: boolean): Permits {
    return new Permits(paused, this.grants, this.copies);
  }

  static none(): Permits {
    return new Permits(true, []);
  }

  /** 손 · 대상 · 모드를 할 수 있으면 null, 아니면 까닭. target null = 대상 없는 동작(손 전체 권한이 있어야) */
  deny(scope: ScriptScope, hand: Hand, target: string | null, mode: Mode): Denial | null {
    if (this.paused) return 'paused';
    if (!Permits.inScope(scope, hand, target)) return 'out_of_scope';
    const ok = Permits.withCopies(this.grants, this.copies()).some(
      (g) =>
        !g.localOff &&
        g.hand === hand &&
        (mode === 'read' || g.mode === 'write') &&
        Permits.covers(hand, g.target, target),
    );
    return ok ? null : 'no_grant';
  }

  /** 동작에게 주는 물음 둘: 이 사이트가 범위 안인가, 이 파일을 읽을 권한이 있는가. 권한은 물을 때마다 지금 것을 본다 */
  static reach(scope: ScriptScope, now: () => Permits) {
    return {
      site: (url: string | null) => Permits.siteIn(scope, url),
      file: (path: string) => now().deny({ hands: ['files'] }, 'files', path, 'read') === null,
    };
  }

  /** 받은 권한 (앱 화면의 권한 탭) */
  get list(): readonly Grant[] {
    return this.grants;
  }

  /** 쓰기 권한의 폴더들: 파일(L1: 앱 안의 Moda가 작업 폴더에서 일해도 되는지)이나 셸(O4c: 테스트를 돌려도 되는지). 멈춰 있으면 없다 */
  static writableFolders(
    paused: boolean,
    grants: readonly Grant[],
    copies: readonly CopyFolder[] = [],
    hand: 'files' | 'shell' = 'files',
  ): string[] {
    if (paused) return [];
    return Permits.withCopies(grants, copies)
      .filter((g) => g.hand === hand && g.mode === 'write' && !g.localOff)
      .map((g) => g.target);
  }

  /** 원본을 덮는 파일 · 셸 권한은 그 사본에도 같은 모드로. 권한을 끄면 사본도 함께 막힌다 */
  private static withCopies(grants: readonly Grant[], copies: readonly CopyFolder[]): Grant[] {
    const more = copies.flatMap((copy) =>
      grants
        .filter((g) => (g.hand === 'files' || g.hand === 'shell') && !g.localOff)
        .filter((g) => Permits.covers(g.hand, g.target, copy.source))
        .map((g) => ({ ...g, target: Permits.targetOf(g.hand, copy.path) })),
    );
    return [...grants, ...more];
  }

  /** 이 컴퓨터에서 끈 권한 (사람이 허브 화면에서 끔 → grant.off) */
  has(grantId: string): boolean {
    return this.grants.some((g) => g.id === grantId);
  }

  /** 브라우저 창의 주소가 스크립트의 sites 안인가 (H4f: 데스크톱 손이 브라우저를 다룰 때). 빈 sites는 전체 */
  static siteIn(scope: ScriptScope, url: string | null): boolean {
    if (!scope.sites || scope.sites.length === 0) return true;
    if (url === null) return false;
    const host = Permits.targetOf('browser', url);
    return scope.sites.some((t) => Permits.covers('browser', Permits.targetOf('browser', t), host));
  }

  private static inScope(scope: ScriptScope, hand: Hand, target: string | null): boolean {
    if (!scope.hands.includes(hand)) return false;
    const list = hand === 'browser' ? scope.sites : hand === 'desktop' ? scope.apps : scope.folders;
    if (!list || list.length === 0) return true;
    if (target === null) return false;
    return list.some((t) => Permits.covers(hand, Permits.targetOf(hand, t), target));
  }

  /** 권한의 대상(다듬은 값)이 동작의 대상을 덮는가 */
  static covers(hand: Hand, granted: string, target: string | null): boolean {
    if (granted === '') return true;
    if (target === null) return false;
    const t = Permits.targetOf(hand, target);
    if (hand === 'browser') return t === granted || t.endsWith(`.${granted}`);
    if (hand === 'desktop') return t.toLowerCase() === granted.toLowerCase();
    if (granted === '/') return t.startsWith('/');
    return t === granted || t.startsWith(`${granted}/`);
  }

  /** 서버의 HubGrant.targetOf와 같은 다듬기: 호스트 · 절대 경로 · 앱 이름. 다듬지 못하면 빈 글자가 아닌 그대로 */
  static targetOf(hand: Hand, raw: string): string {
    const text = raw.trim();
    if (hand === 'browser') {
      if (!text.includes('://')) return text.toLowerCase();
      try {
        return new URL(text).hostname.toLowerCase();
      } catch {
        return text.toLowerCase();
      }
    }
    if (hand === 'files' || hand === 'shell') {
      const path = text.replace(/\\/g, '/').replace(/\/+$/, '');
      if (path.split('/').includes('..')) return '\0'; // 어떤 권한도 덮지 않는다
      return path === '' ? '/' : path;
    }
    return text;
  }
}
