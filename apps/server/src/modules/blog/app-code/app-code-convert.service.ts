import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { type Actor, BlobStore, Database, EntityService, type Sql } from '../../platform';
import type { AppRow } from '../blog.tables';
import { type PageFileEntry, PageFiles } from '../page/page-files';
import { AppCode } from './app-code';
import { AppCodeQuery } from './app-code.query';
import { AppCodeRepository } from './app-code.repository';
import { AppCodeBundle } from './app-code-bundle';
import type { AppCodeFiles } from './app-code-files';
import { AppManifest } from './app-manifest';

// 템플릿 앱 전환 (2026-11-28, 스토어 14 A5): 템플릿 앱(Mustache)을 없앴다. 템플릿 버전이 보이던 앱에
// 같은 데이터를 moida-data · moida.js로 그리는 정적 버전을 한 번 쌓아 바로 보인다 (AppCode.convert).
// 새 버전 = 시작 코드(starters/app) + 앞 버전의 HTML 아닌 파일(그림 · CSS · JS, 시작 코드와 이름이 겹치면 앞 버전의 아이콘만 남긴다)
// + 앞 선언서의 바깥 주소 · 회원 · 권한 · 테마 · 표를 그대로 둔 moida.json(render만 static).
// 버전은 추가만 하고(원칙 2) 앞 템플릿 버전은 기록에 남는다. 서버가 시작할 때마다 돌지만 전환할 앱이 없으면 아무것도 하지 않는다
// (보이는 버전이 이미 정적이면 건너뛴다). 복원한 옛 백업의 템플릿 코드도 다음 시작 때 같은 길로 전환된다.
@Injectable()
export class AppCodeConvertService extends EntityService<AppCode> {
  /** 시작 코드가 그리는 파일: 앞 버전의 같은 이름은 버린다 (아이콘은 앞 버전의 것을 남긴다) */
  private static readonly OWN: readonly string[] = ['app.js', 'app.css'];
  private readonly log = new Logger('템플릿 앱 전환');

  constructor(
    db: Database,
    private readonly blobs: BlobStore,
    private readonly code: AppCodeQuery,
  ) {
    super(db);
  }

  protected store(tx: Sql): AppCodeRepository {
    return new AppCodeRepository(tx);
  }

  /** 템플릿 버전이 보이는 모든 앱을 전환한다. 전환한 앱 수. 앱 하나가 실패해도 다른 앱은 계속한다 (다음 시작 때 다시) */
  async convertAll(actor: Actor): Promise<number> {
    actor.assertOwnerOrSystem();
    let converted = 0;
    for (const app of await this.code.codedApps(actor)) {
      try {
        if (await this.convert(actor, app)) converted += 1;
      } catch (error) {
        this.log.error(`앱 ${app.slug}을 전환하지 못했어요`, error);
      }
    }
    return converted;
  }

  /** 앱 하나. 보이는 버전이 템플릿이 아니거나 그사이 코드가 바뀌었으면 false */
  private async convert(actor: Actor, app: Readonly<AppRow>): Promise<boolean> {
    // 지금 코드가 보인 버전은 앱 줄에 render static을 둔다: 그 밖(옛 템플릿 · 복원한 옛 백업)만 본다
    if ((app.code_manifest as { render?: unknown } | null)?.render === AppManifest.STATIC)
      return false;
    const old = await this.code.filesOf(actor, app, app.code_seq);
    if (!(await this.code.templatedOf(actor, old))) return false;
    const bundle = await this.bundleOf(actor, app, old);
    return this.transaction(async (tx) => {
      const codes = this.store(tx);
      const code = await codes.lockOrNull(app.space_id, app.id);
      // 그사이 다른 버전이 생겼거나 보이는 버전이 바뀌었다: 다음 시작 때 다시 본다
      if (code === null || code.latestSeq !== app.code_versions || !code.shows(app.code_seq))
        return false;
      code.convert(bundle, new Date());
      await codes.save(code);
      return true;
    });
  }

  /** 시작 코드 + 앞 버전의 HTML 아닌 파일 + 옮긴 선언서. 파일은 트랜잭션 전에 BlobStore에 쓴다 */
  private async bundleOf(
    actor: Actor,
    app: Readonly<AppRow>,
    old: AppCodeFiles,
  ): Promise<AppCodeBundle> {
    const starter = await this.code.filesOf(actor, app, 0);
    const manifest = AppManifest.legacy(await this.code.manifestTextOf(actor, old));
    const manifestBytes = Buffer.from(manifest, 'utf8');
    const kept = old.files
      .toJSON()
      .filter(
        (f) =>
          !AppCodeBundle.isHtml(f.name) &&
          f.name !== AppCodeBundle.MANIFEST &&
          f.name !== AppCodeBundle.LEGACY_MANIFEST &&
          !AppCodeConvertService.OWN.includes(f.name),
      );
    const names = new Set(kept.map((f) => f.name));
    const entries: PageFileEntry[] = [
      ...starter.files
        .toJSON()
        .filter((f) => !names.has(f.name) && f.name !== AppCodeBundle.MANIFEST),
      ...kept,
      {
        name: AppCodeBundle.MANIFEST,
        blobHash: createHash('sha256').update(manifestBytes).digest('hex'),
        mime: PageFiles.typeOf(AppCodeBundle.MANIFEST),
        sizeBytes: manifestBytes.length,
      },
    ];
    for (const f of starter.files.toJSON()) {
      const bytes = starter.starterBytes(f.name);
      if (bytes) await this.blobs.save(bytes, f.mime);
    }
    await this.blobs.save(manifestBytes, PageFiles.typeOf(AppCodeBundle.MANIFEST));
    const sorted = entries.sort((a, b) => (a.name < b.name ? -1 : 1));
    return AppCodeBundle.of(AppCodeBundle.files(sorted), manifest);
  }
}
