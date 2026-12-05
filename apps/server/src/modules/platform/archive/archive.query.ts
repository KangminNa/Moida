import type { Readable } from 'node:stream';
import { Injectable } from '@nestjs/common';
import { Actor } from '../base/actor';
import { BaseQuery } from '../base/base-query';
import { ZipStream } from '../base/zip-stream';
import { ArchiveFile } from './archive-file';
import type { ArchivePart } from './archive-part';

/** 보관 형식 버전. 형식을 바꾸면 올리고 docs/보관형식.md와 복원 쪽을 함께 고친다 */
const ARCHIVE_FORMAT = 1;

/** 내려줄 백업 zip: 미리 센 크기와 흘려 쓰는 내용 */
export class ArchiveDownload {
  constructor(
    readonly size: number,
    readonly stream: Readable,
  ) {}
}

/** 등록된 복원 하나 */
class RestoreStep {
  constructor(
    readonly read: (files: readonly ArchiveFile[]) => ArchivePart,
    readonly after: readonly string[],
  ) {}
}

// Moida의 내용을 보관 형식 파일 묶음으로 만든다. 맨 위 moida.json은 여기서, 내용은 각 모듈이 만든다.
// platform은 다른 모듈의 스키마를 모르므로, 내용을 가진 모듈이 onModuleInit에서 자기 파일을 만드는 방법을 등록한다.
//
//   archive.register('vault', (actor) => this.files(actor));
//
// 등록하는 일은 자기 Query의 메서드 하나다. SystemActor로 부르면 공간이 없을 수 있다.
// 비밀값(기기, 토큰, 로그인, 비밀 설정)은 어느 모듈도 파일에 넣지 않는다.
// 복원도 같은 방식이다: 내용을 가진 모듈이 자기 파일을 읽는 방법을 등록한다 (ArchiveRestoreService가 돌린다).
//
//   archive.registerRestore('vault', (files) => VaultRestore.read(files));
@Injectable()
export class ArchiveQuery extends BaseQuery {
  /** 앞부분의 `moida_format` 값 */
  static readonly FORMAT = ARCHIVE_FORMAT;

  private readonly sources = new Map<string, (actor: Actor) => Promise<readonly ArchiveFile[]>>();
  private readonly restores = new Map<string, RestoreStep>();

  register(name: string, files: (actor: Actor) => Promise<readonly ArchiveFile[]>): void {
    if (this.sources.has(name)) throw new Error(`이미 등록된 보관 파일이에요: ${name}`);
    this.sources.set(name, files);
  }

  /** read는 파일 전부를 받아 자기 몫을 읽는다. after: 이 모듈보다 먼저 들여올 모듈들 */
  registerRestore(
    name: string,
    read: (files: readonly ArchiveFile[]) => ArchivePart,
    after: readonly string[] = [],
  ): void {
    if (this.restores.has(name)) throw new Error(`이미 등록된 복원이에요: ${name}`);
    this.restores.set(name, new RestoreStep(read, after));
  }

  /** 등록한 복원을 들여올 순서대로 */
  restoreSteps(): readonly ((files: readonly ArchiveFile[]) => ArchivePart)[] {
    const ordered: string[] = [];
    const visit = (name: string): void => {
      if (ordered.includes(name)) return;
      for (const first of this.restores.get(name)?.after ?? []) visit(first);
      ordered.push(name);
    };
    for (const name of this.restores.keys()) visit(name);
    return ordered.flatMap((name) => this.restores.get(name)?.read ?? []);
  }

  async files(actor: Actor): Promise<readonly ArchiveFile[]> {
    actor.assertCan(Actor.READ_ALL);
    const head = { format: ARCHIVE_FORMAT, generator: 'moida', spec: 'docs/보관형식.md' };
    const files = [ArchiveFile.text('moida.json', `${JSON.stringify(head, null, 2)}\n`)];
    for (const read of this.sources.values()) files.push(...(await read(actor)));
    return files;
  }

  /**
   * 백업: 보관 형식 그대로 묶은 zip (주인만). 비공개 내용이 들어 있다.
   * 흘려 쓴다 (ZipStream, 작업장 W5): 작업장의 파일은 열 때 읽어 메모리에 올리지 않는다
   */
  async zip(actor: Actor): Promise<ArchiveDownload> {
    actor.assertOwner();
    const parts = (await this.files(actor)).map((file) => file.zipPart());
    return new ArchiveDownload(ZipStream.sizeOf(parts), ZipStream.of(parts));
  }
}
