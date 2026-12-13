import { Module, type OnModuleInit } from '@nestjs/common';
import { BlobStore, CoreWorkers, EventCatalog, FindQuery } from '../platform';
import { DriveArchiveQuery } from './archive/drive-archive.query';
import { DocDraftQuery } from './doc/doc-draft.query';
import { DocDraftService } from './doc/doc-draft.service';
import events from './drive.events.json';
import { DriveCollab } from './drive-collab';
import { DriveNotices } from './drive-notices';
import { DriveTools } from './drive-tools';
import { FileShareController } from './share/file-share.api';
import { FileShareQuery } from './share/file-share.query';
import { FileShareService } from './share/file-share.service';
import { DriveController } from './tree/drive.api';
import { DrivePolicy } from './tree/drive.policy';
import { DriveQuery } from './tree/drive.query';
import { DriveFileController } from './tree/drive-file.api';
import { DriveFileService } from './tree/drive-file.service';
import { DriveFindQuery } from './tree/drive-find.query';
import { DriveFolderService } from './tree/drive-folder.service';
import { DriveMirrorService } from './tree/drive-mirror.service';
import { FindMirrorHandler } from './tree/find-mirror.handler';
import { OutputMirrorHandler } from './tree/output-mirror.handler';
import { ProjectFolderHandler } from './tree/project-folder.handler';
import { RoomMirrorHandler } from './tree/room-mirror.handler';

// 파일 (2026-12-11 D1 · D2, docs/기획서.md 결정): 관리자의 폴더 · 파일 · 문서. 원본은 Moida이고 버전을 쌓는다.
// 프로젝트와는 id로만 잇는다 (drive는 task를 가져오지 않는다). 공간 한도는 MOIDA_DRIVE_MAX_GB · MOIDA_DISK_RESERVE_GB (DrivePolicy.fromEnv)
@Module({
  providers: [
    { provide: DrivePolicy, useFactory: () => DrivePolicy.fromEnv() },
    DriveQuery,
    DriveFindQuery,
    DriveFolderService,
    ProjectFolderHandler,
    DriveMirrorService,
    OutputMirrorHandler,
    RoomMirrorHandler,
    FindMirrorHandler,
    DriveFileService,
    DriveArchiveQuery,
    DocDraftQuery,
    DocDraftService,
    DriveCollab,
    DriveNotices,
    FileShareQuery,
    FileShareService,
    DriveTools,
    ...DriveTools.PROVIDERS,
  ],
  controllers: [DriveController, DriveFileController, FileShareController],
  exports: [DriveTools],
})
export class DriveModule implements OnModuleInit {
  constructor(
    private readonly blobs: BlobStore,
    private readonly query: DriveQuery,
    private readonly workers: CoreWorkers,
    private readonly projectFolders: ProjectFolderHandler,
    private readonly outputMirror: OutputMirrorHandler,
    private readonly roomMirror: RoomMirrorHandler,
    private readonly findMirror: FindMirrorHandler,
    private readonly finder: FindQuery,
    private readonly found: DriveFindQuery,
  ) {}

  onModuleInit(): void {
    EventCatalog.define('drive', events);
    // 프로젝트마다 폴더 (F1): task의 프로젝트 이벤트를 받는다
    this.workers.on(ProjectFolderHandler.TOPIC, this.projectFolders);
    // 프로젝트 파일로 비추기 (F2): 결과물 · 작업 결과물 버전
    this.workers.on(OutputMirrorHandler.TOPIC, this.outputMirror);
    this.workers.on(RoomMirrorHandler.TOPIC, this.roomMirror);
    // 찾기 흐름의 문서 (2026-12-12)
    this.workers.on(FindMirrorHandler.TOPIC, this.findMirror);
    // 찾기 (2026-12-12): 파일 이름 · 문서 글
    this.finder.register([DriveFindQuery.KIND], (a, i) => this.found.found(a, i));
    this.blobs.registerUse(
      ['drive.files.blob_hash', 'drive.file_revisions.blob_hash'],
      (actor, hashes) => this.query.usedBlobs(actor, hashes),
    );
  }
}
