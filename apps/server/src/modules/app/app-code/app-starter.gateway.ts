import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { BaseGateway } from '../../platform';

// 앱의 시작 코드 (스토어 1-6 · 14 A5, docs/스토어.md 9장). 저장소 apps/server/starters/의 파일이고 서버 이미지에 함께 든다:
// 프로세스가 도는 동안 바뀌지 않아 처음 한 번 읽어 둔다. 앱 종류마다 다른 템플릿은 2026-11-28에 없앴다:
// 시작 코드는 하나(starters/app)이고, 그 주소의 데이터(글 · 메뉴 · 호 · 페이지 · 커뮤니티 글)를 그리는 틀 없는 정적 앱이다.
// 코드가 없는 앱은 이 한 벌로 보이고, 처음 고칠 때(AI 작업 · 시작 코드로) 그 앱의 버전 1로 복사된다.
export class AppStarterGateway extends BaseGateway {
  protected readonly name = '시작 코드';
  /** 모든 앱의 시작 코드 폴더 */
  private static readonly STARTER = 'app';
  /** 폴더 없는 파일 이름만 (PageFiles와 같은 규칙) */
  private static readonly NAME = /^[^/\\.][^/\\]{0,119}$/;
  /**
   * 이름 있는 시작 화면 (2026-11-26): 시작 코드 대신 고를 수 있는 완성된 화면.
   *   intro: Moida 소개 페이지 (사이트 이름 · 이 서버의 공개 앱을 moida-data에서 읽는다). 설치하면 첫 화면으로 만든다
   *   community: 시작 코드에 회원 · 회원 글을 켠 선언서(moida.json의 members · community)만 얹은 것 (2026-11-28,
   *     스토어의 "회원 글 · 댓글 받기": 앱 종류 대신 선언서로 정한다)
   *   blog: 시작 코드에 글 표 posts(공개하는 표 · 기록 · RSS)와 그 글을 그리는 app.js를 얹은 것 (Moida 2 S5b, 블로그 → 앱)
   *   magazine: 시작 코드에 호 표 issues(공개 · 기록 · RSS)와 글 표 posts(issue 칸으로 호를 가리킴),
   *     호 목록 · 호 · 글 화면의 app.js를 얹은 것 (S5 남은 일)
   */
  static readonly NAMED: readonly string[] = ['intro', 'community', 'blog', 'magazine'];
  /** 다른 시작 폴더 위에 얹는 이름 있는 시작 화면: 그 폴더의 파일에 자기 파일을 덮는다 */
  private static readonly ON: Readonly<Record<string, string>> = {
    community: 'app',
    blog: 'app',
    magazine: 'app',
  };
  private starter: ReadonlyMap<string, Buffer> | null = null;
  private readonly named = new Map<string, ReadonlyMap<string, Buffer>>();

  constructor(private readonly dir: string) {
    super();
  }

  static fromEnv(): AppStarterGateway {
    return new AppStarterGateway(resolve(process.cwd(), 'starters'));
  }

  /** 시작 코드: 파일 이름 → 내용 (이름 순) */
  files(): ReadonlyMap<string, Buffer> {
    if (this.starter === null) this.starter = this.sorted(AppStarterGateway.STARTER);
    return this.starter;
  }

  /** 이름 있는 시작 화면의 파일 (이름 순). NAMED에 없는 이름이면 null */
  template(name: string): ReadonlyMap<string, Buffer> | null {
    if (!AppStarterGateway.NAMED.includes(name)) return null;
    const cached = this.named.get(name);
    if (cached) return cached;
    const base = AppStarterGateway.ON[name];
    const files = this.sorted(name, base === undefined ? [] : [...this.read(base)]);
    this.named.set(name, files);
    return files;
  }

  private sorted(
    folder: string,
    under: readonly (readonly [string, Buffer])[] = [],
  ): ReadonlyMap<string, Buffer> {
    const files = new Map([...under, ...this.read(folder)]);
    return new Map([...files].sort(([a], [b]) => a.localeCompare(b)));
  }

  private read(folder: string): Map<string, Buffer> {
    const path = join(this.dir, folder);
    const names = existsSync(path) ? readdirSync(path) : [];
    return new Map(
      names
        .filter((n) => AppStarterGateway.NAME.test(n))
        .map((n) => [n, readFileSync(join(path, n))] as const),
    );
  }
}
