import { Injectable, type OnModuleInit } from '@nestjs/common';
import { NoticeCatalog, NoticeKind, type NoticeNew } from '../platform';
import type { DriveFileView } from './tree/drive.view';

// drive가 알리는 것 (파일 D4). Moda가 만든 문서만 기록 한 줄 (같은 트랜잭션에서 Notices.post). 어디로 · 언제는 platform이 정한다
@Injectable()
export class DriveNotices implements OnModuleInit {
  static readonly MODA_PUT = 'drive.moda_put';

  constructor(private readonly catalog: NoticeCatalog) {}

  onModuleInit(): void {
    this.catalog.define(new NoticeKind(DriveNotices.MODA_PUT, 'Moda가 만든 문서', NoticeKind.LOG));
  }

  /** Moda가 문서를 만들었다는 기록 한 줄 (MCP drive_put), 허브의 파일을 남겼다는 기록 (H3b hub_file_keep). 기록 등급이라 알림 센터에만 */
  static madeByModa(spaceId: string, view: DriveFileView): NoticeNew {
    const f = view.toJSON();
    return {
      space_id: spaceId,
      kind: DriveNotices.MODA_PUT,
      severity: NoticeKind.LOG,
      title:
        f.kind === 'doc'
          ? `Moda가 문서를 만들었어요: ${f.name}`
          : `Moda가 파일을 남겼어요: ${f.name}`,
      body: '파일에서 열어 볼 수 있어요',
      link: `/admin/drive?file=${f.id}`,
      group_key: `drive-moda-put:${f.id}`,
      data: { fileId: f.id },
    };
  }
}
