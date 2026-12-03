import { RuleViolation } from '../../platform';
import { type PageFileEntry, PageFiles } from '../page/page-files';
import { AppFunctionsSpec } from './app-function-spec';
import { AppManifest } from './app-manifest';

// 앱 코드 버전 하나의 파일 묶음 (스토어 1-6, docs/스토어.md 9.2). 파일 규칙(폴더 없는 이름 · 100개 · index.html · 형식)은
// 페이지와 같아 PageFiles를 그대로 쓰고, 앱 코드만의 규칙을 더한다: 크기 한도와 moida.json(선언서).
// 앱은 모두 정적 앱이다 (스토어 9.13 · 14 A5, 2026-11-28 사용자 결정 "템플릿 앱은 이제 없어"): 파일을 그대로 내보내고 웹은
// <base>와 데이터 블록만 더한다. 폴더가 든 이름(`assets/app.js`) · 파일 500개까지. 코드는 우리 서버에서 실행되지 않는다.
export class AppCodeBundle {
  /** 묶음의 설정 파일. 없으면 바깥 주소 없음 */
  static readonly MANIFEST = 'moida.json';
  /** 옛 이름의 설정 파일 (2026-11-28 이름 cairn → moida 전에 만든 앱 코드). 새 이름이 없을 때만 읽는다 */
  static readonly LEGACY_MANIFEST = 'cairn.json';
  /** 앱의 디자인 문서 (2026-11-25, 스킬 moida-make의 design-research.md): 에이전트가 읽고 고치는 파일이라 방문자에게 내보내지 않는다 */
  static readonly DESIGN = 'design.md';
  /** 앱 QA의 기능 목록 폴더 (qa/features.json, 2026-11-29 스토어 16장): 방문자에게 내보내지 않는다 */
  static readonly QA_FOLDER = 'qa/';
  /** 버전 하나의 크기 합 · HTML 파일 하나의 크기 */
  static readonly BYTES_MAX = 20 * 1024 * 1024;
  static readonly HTML_BYTES_MAX = 1024 * 1024;
  static readonly MANIFEST_BYTES_MAX = 16 * 1024;
  private static readonly HTML = /\.html$/i;

  /** 묶음의 설정 파일 이름: moida.json, 그것이 없고 옛 cairn.json이 있으면 그것 (has: 묶음에 그 이름이 있는가) */
  static manifestName(has: (name: string) => boolean): string {
    return !has(AppCodeBundle.MANIFEST) && has(AppCodeBundle.LEGACY_MANIFEST)
      ? AppCodeBundle.LEGACY_MANIFEST
      : AppCodeBundle.MANIFEST;
  }

  private constructor(
    readonly files: PageFiles,
    /** 선언서 (moida.json. 없으면 AppManifest.NONE) */
    readonly manifest: AppManifest,
  ) {}

  get hosts(): readonly string[] {
    return this.manifest.hosts;
  }

  /** 앱 코드의 파일 목록: 폴더가 든 이름까지 읽는다 */
  static files(raw: unknown): PageFiles {
    return PageFiles.of(raw, true);
  }

  /** 선언서의 규칙에 맞는가 (회원 규칙의 표는 회원을 받는 앱에서만). 아니면 RuleViolation */
  assertFits(): void {
    this.manifest.assertFits();
  }

  /**
   * 파일 목록과 moida.json의 글(있으면)에서. 규칙에 맞지 않으면 RuleViolation.
   * manifest: moida.json의 내용. 파일이 있는데 null이면 읽을 수 없는 크기라 거절한다
   */
  static of(files: PageFiles, manifest: string | null): AppCodeBundle {
    const entries = files.toJSON();
    const bytes = entries.reduce((sum, f) => sum + f.sizeBytes, 0);
    if (bytes > AppCodeBundle.BYTES_MAX)
      throw new RuleViolation(
        `앱 코드는 합쳐 ${AppCodeBundle.mb(AppCodeBundle.BYTES_MAX)}까지예요`,
      );
    const name = AppCodeBundle.manifestName((n) => files.find(n) !== null);
    const listed = files.find(name);
    if (listed !== null && manifest === null) throw new RuleViolation(`${name}을 읽을 수 없어요`);
    const declared = listed === null ? AppManifest.NONE : AppManifest.of(manifest ?? '');
    const logo = declared.theme?.logo ?? null;
    if (logo !== null && files.find(logo) === null)
      throw new RuleViolation(`테마의 로고 파일이 묶음에 없어요: ${logo}`);
    // HTML은 웹이 주소 기준 · 데이터를 넣어 보내므로 파일 하나의 크기만 본다
    const big = entries.find(
      (f) => AppCodeBundle.isHtml(f.name) && f.sizeBytes > AppCodeBundle.HTML_BYTES_MAX,
    );
    if (big)
      throw new RuleViolation(
        `HTML 파일 하나는 ${AppCodeBundle.mb(AppCodeBundle.HTML_BYTES_MAX)}까지예요: ${big.name}`,
      );
    return new AppCodeBundle(files, declared.withCode(files));
  }

  /**
   * 방문자에게 내보내지 않는 파일인가: 디자인 문서와 함수의 코드(functions/, 함수 칸만 받는다, docs/앱함수.md).
   * 함수 코드에는 비밀값이 없지만(값은 콘솔에) 웹훅 검사 같은 서버 쪽 규칙을 방문자에게 보이지 않는다.
   * 앱 QA의 기능 목록(qa/features.json, 2026-11-29 스토어 16장)도 다음 사람이 고칠 때 쓰는 문서라 내보내지 않는다
   */
  static isPrivate(name: string): boolean {
    return (
      name === AppCodeBundle.DESIGN ||
      name.startsWith(AppFunctionsSpec.FOLDER) ||
      name.startsWith(AppCodeBundle.QA_FOLDER)
    );
  }

  /** 화면으로만 나가는 파일인가 (웹이 데이터 블록을 넣는다) */
  static isHtml(name: string): boolean {
    return AppCodeBundle.HTML.test(name);
  }

  /** moida.json의 글 → 선언서. 모양이 틀리면 RuleViolation */
  static manifestOf(manifest: string): AppManifest {
    return AppManifest.of(manifest);
  }

  /** 두 버전의 파일 비교 (이름 · 내용 해시). 앞이 시작 코드여도 같은 모양이다 */
  static diff(
    before: PageFiles,
    after: PageFiles,
  ): { added: string[]; changed: string[]; removed: string[] } {
    const old = new Map<string, PageFileEntry>(before.toJSON().map((f) => [f.name, f]));
    const now = after.toJSON();
    return {
      added: now.filter((f) => !old.has(f.name)).map((f) => f.name),
      changed: now
        .filter((f) => old.has(f.name) && old.get(f.name)?.blobHash !== f.blobHash)
        .map((f) => f.name),
      removed: [...old.keys()].filter((name) => after.find(name) === null),
    };
  }

  private static mb(bytes: number): string {
    return `${bytes / 1024 / 1024}MB`;
  }
}
