import { createHash } from 'node:crypto';
import { ArchiveBlob, type ArchiveFile, BaseEntity, RuleViolation } from '../../platform';
import type { AppCodeVersionNew } from '../blog.tables';
import { type PageFileEntry, PageFiles } from '../page/page-files';
import { AppCodeBundle } from './app-code-bundle';
import { AppManifest } from './app-manifest';

// 보관 파일의 앱 코드 (스토어 1-6c, docs/보관형식.md): blog/apps/<앱 주소>/code/<파일>은 백업할 때 방문자에게 보이던 버전의 파일이다.
// 복원하면 그 앱의 버전 1(source restore)이 되어 바로 보인다. 버전 기록과 확인 대기 버전은 싣지 않는다 (코드는 지금 모양이 곧 앱이다).
// 파일은 사람이 올리거나 AI가 만든 것이라 믿지 않는다: 저장할 때와 같은 묶음 규칙(AppCodeBundle)을 지나야 들어온다.
export class RestoredAppCode {
  static readonly PATH = /^blog\/apps\/([^/]+)\/code\/(.+)$/;
  /** 복원한 코드의 버전 번호 · 출처 */
  private static readonly SEQ = 1;
  private static readonly SOURCE = 'restore';

  private constructor(
    /** 이 코드를 쓰는 앱의 주소 */
    readonly slug: string,
    private readonly files: PageFiles,
    /** 파일의 내용 (복원이 BlobStore에 먼저 저장한다) */
    readonly blobs: readonly ArchiveBlob[],
    /** 이 코드의 선언서를 정리한 모양 (앱 줄의 code_manifest) */
    private readonly manifest: unknown,
  ) {}

  /** 보관 파일 가운데 앱 코드를 앱 주소마다 묶는다. 묶음 규칙에 맞지 않으면 RuleViolation (어느 앱인지 붙여) */
  static read(files: readonly ArchiveFile[]): ReadonlyMap<string, RestoredAppCode> {
    const grouped = new Map<string, ArchiveFile[]>();
    for (const file of files) {
      const slug = RestoredAppCode.PATH.exec(file.path)?.[1];
      if (slug !== undefined) grouped.set(slug, [...(grouped.get(slug) ?? []), file]);
    }
    const codes = new Map<string, RestoredAppCode>();
    for (const [slug, group] of grouped) codes.set(slug, RestoredAppCode.of(slug, group));
    return codes;
  }

  private static of(slug: string, group: readonly ArchiveFile[]): RestoredAppCode {
    const entries: PageFileEntry[] = [];
    const blobs: ArchiveBlob[] = [];
    let manifest: string | null = null;
    for (const file of group) {
      const name = RestoredAppCode.PATH.exec(file.path)?.[2] ?? '';
      const mime = PageFiles.typeOf(name);
      const blobHash = createHash('sha256').update(file.body).digest('hex');
      entries.push({ name, blobHash, mime, sizeBytes: file.body.length });
      blobs.push(new ArchiveBlob(file.body, mime));
      const declared = name === AppCodeBundle.MANIFEST || name === AppCodeBundle.LEGACY_MANIFEST;
      // 새 이름이 먼저다: 옛 이름은 아직 아무것도 읽지 않았을 때만 (2026-11-28 이름 바꾸기 전의 백업)
      if (declared && file.body.length <= AppCodeBundle.MANIFEST_BYTES_MAX)
        if (name === AppCodeBundle.MANIFEST || manifest === null)
          manifest = file.body.toString('utf8');
    }
    try {
      const files = AppCodeBundle.files(entries.sort((a, b) => (a.name < b.name ? -1 : 1)));
      // 템플릿 앱 시절의 백업 (2026-11-28 전): 선언서의 render만 static으로 읽고 파일은 그대로 넣는다.
      // 서버가 시작할 때 템플릿 앱 전환(AppCodeConvertService)이 같은 데이터를 그리는 정적 버전을 쌓는다
      const legacy = AppManifest.isLegacy(manifest);
      const bundle = AppCodeBundle.of(files, legacy ? AppManifest.legacy(manifest) : manifest);
      // 앱 줄의 render를 template으로 두어 전환이 알아본다 (선언서를 읽을 때는 render를 보지 않는다)
      const shown = legacy
        ? { ...bundle.manifest.toJSON(), render: AppManifest.TEMPLATED }
        : bundle.manifest.toJSON();
      return new RestoredAppCode(slug, files, blobs, shown);
    } catch (error) {
      if (error instanceof RuleViolation)
        throw new RuleViolation(`앱 ${slug}의 코드: ${error.message}`);
      throw error;
    }
  }

  /** 버전 1 행 (복원한 앱의 code_seq · code_versions는 1이 된다). 만든 때는 복원한 때다 */
  versionRow(appId: string, spaceId: string): AppCodeVersionNew {
    return {
      id: BaseEntity.newId(),
      app_id: appId,
      space_id: spaceId,
      seq: RestoredAppCode.SEQ,
      files: this.files.toJSON(),
      source: RestoredAppCode.SOURCE,
    };
  }

  /**
   * 복원한 앱 행에 더할 코드 칸: 이 버전이 보이는 버전이다. 선언한 표는 이 버전을 다시 보이거나 새 버전이 보일 때 맞춰진다
   * (복원은 이벤트를 내지 않는다, 스토어 12.4)
   */
  get shown(): { code_seq: number; code_versions: number; code_manifest: unknown } {
    return {
      code_seq: RestoredAppCode.SEQ,
      code_versions: RestoredAppCode.SEQ,
      code_manifest: this.manifest,
    };
  }
}
