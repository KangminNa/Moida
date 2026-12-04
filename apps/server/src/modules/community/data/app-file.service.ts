import { Injectable } from '@nestjs/common';
import {
  type Actor,
  BaseService,
  BlobStore,
  Database,
  Lookups,
  MemberActor,
  NotFound,
  RuleViolation,
  type Sql,
} from '../../platform';
import type { MemberPlace } from '../member/member.input';
import { MemberRepository } from '../member/member.repository';
import { AppFile } from './app-file';
import type { AdminUploadInput, UploadFileInput } from './app-file.input';
import { AppFileRepository } from './app-file.repository';
import type { AppFileView } from './app-file.view';
import { AppFileRefs } from './app-file-ref.policy';
import { AppTableRepository } from './app-table.repository';

// 앱 표의 그림 올리기 (S5 남은 일, 칸 종류 file). 파일은 트랜잭션 밖에서 platform BlobStore에 쓰고(같은 내용이면 있던 파일),
// 앱이 받은 파일의 줄(app_files)만 트랜잭션에서 남긴다. 그 뒤 표의 file 칸에 { hash }로 넣는다 (AppFileRepository.checked).
// - 관리자: 앱 관리의 데이터 탭 (기본 도메인)
// - 회원: moida.upload (앱 도메인, 회원이 넣을 수 있는 표에 file 칸이 있을 때만 · 회원마다 AppFile.PER_MEMBER개까지)
// 저장하지 못하면 파일만 남고, 아무도 쓰지 않으니 platform의 청소가 지운다
@Injectable()
export class AppFileService extends BaseService {
  constructor(
    db: Database,
    private readonly lookups: Lookups,
    private readonly blobs: BlobStore,
  ) {
    super(db);
  }

  /** 관리자: 그 공간의 앱에 그림 하나 */
  async adminUpload(actor: Actor, req: AdminUploadInput): Promise<AppFileView> {
    actor.assertOwner();
    const spaceId = actor.requireSpace();
    await this.lookups.assertVisible('app', actor, [req.appId], '없는 앱이에요');
    const blob = await this.blobs.save(req.file.bytes, req.file.mime);
    return this.transaction((tx) =>
      AppFileService.received(
        tx,
        AppFile.receive(spaceId, req.appId, blob, 'owner', null, new Date()),
      ),
    );
  }

  /** 회원: 이 앱에 그림 하나 (회원이 넣을 수 있는 표에 file 칸이 있어야 한다) */
  async memberUpload(actor: Actor, place: MemberPlace, req: UploadFileInput): Promise<AppFileView> {
    const me = MemberActor.require(actor, place.appId);
    await this.lookups.assertVisible('app', actor, [place.appId], '없는 주소예요');
    const now = new Date();
    await this.transaction((tx) => AppFileService.assertMemberCan(tx, place.appId, me.id, now));
    const blob = await this.blobs.save(req.bytes, req.mime);
    return this.transaction(async (tx) => {
      await AppFileService.assertMemberCan(tx, place.appId, me.id, now);
      const file = AppFile.receive(place.spaceId, place.appId, blob, 'member', me.id, now);
      return AppFileService.received(tx, file);
    });
  }

  /** 회원 행을 잠가 차단 · 한도를 보고, 회원이 넣을 수 있는 표에 file 칸이 있는지 본다 (없으면 올릴 곳이 없다) */
  private static async assertMemberCan(
    tx: Sql,
    appId: string,
    memberId: string,
    now: Date,
  ): Promise<void> {
    const member = await new MemberRepository(tx).lock(appId, memberId);
    member.assertActive(now);
    const tables = await new AppTableRepository(tx).listOf(appId);
    const takes = tables.some(
      (t) => t.memberInserts && Object.values(t.columns).includes(AppFileRefs.TYPE),
    );
    if (!takes) throw new NotFound('그림을 받는 표가 없어요');
    if ((await new AppFileRepository(tx).countByMember(appId, member.id)) >= AppFile.PER_MEMBER)
      throw new RuleViolation(`한 회원은 그림을 ${AppFile.PER_MEMBER}개까지 올릴 수 있어요`);
  }

  /** 같은 앱에 같은 내용이 있으면 그 줄, 없으면 새 줄 */
  private static async received(tx: Sql, file: AppFile): Promise<AppFileView> {
    const files = new AppFileRepository(tx);
    const had = await files.ofHash(file.appId, file.hash);
    if (had) return had.view();
    await files.save(file);
    return file.view();
  }
}
