import { Injectable, type OnModuleInit } from '@nestjs/common';
import { NoticeCatalog, NoticeKind } from '../platform';
import { Grant } from './grant/grant';

// workshop이 알리는 것 (docs/작업장.md 12.7). 어디로 · 언제 보낼지는 platform이 정한다.
//   참여 청함(즉시): 회원이 참여 링크로 작업 · 프로젝트에 참여를 청했다. 주인이 승인 · 거절할 때까지 한 줄
@Injectable()
export class WorkshopNotices implements OnModuleInit {
  static readonly JOIN_REQUESTED = 'workshop.join.requested';

  constructor(private readonly catalog: NoticeCatalog) {}

  onModuleInit(): void {
    this.catalog.define(
      new NoticeKind(WorkshopNotices.JOIN_REQUESTED, '작업 참여 청함', NoticeKind.IMMEDIATE)
        .from([Grant.CHANGED], (e) =>
          e.data.state === 'requested'
            ? {
                title: '작업에 참여를 청했어요',
                body: '승인하면 함께 작업할 수 있어요',
                link: e.data.roomId
                  ? `/admin/rooms/${String(e.data.roomId)}?tab=people`
                  : '/admin/rooms',
                group_key: `workshop-grant:${String(e.data.grantId)}`,
                data: { grantId: e.data.grantId },
              }
            : null,
        )
        .settledOn([Grant.CHANGED], (e) =>
          e.data.state === 'requested' ? null : `workshop-grant:${String(e.data.grantId)}`,
        ),
    );
  }
}
