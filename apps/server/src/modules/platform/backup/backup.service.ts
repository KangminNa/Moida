import { Injectable } from '@nestjs/common';
import type { Actor } from '../base/actor';
import { BaseService } from '../base/base-service';
import type { BackupDoneInput } from './backup.input';

// 전체 백업의 기록 (docs/설치.md 7장). 백업은 서버 밖의 scripts/backup.sh가 하고, 끝나면 명령줄로 한 줄만 적는다.
// 보안 기록처럼 추가만 하는 줄이라 엔티티를 두지 않는다
@Injectable()
export class BackupService extends BaseService {
  async done(actor: Actor, input: BackupDoneInput): Promise<void> {
    actor.assertOwnerOrSystem();
    await this.transaction(async (tx) => {
      await tx`INSERT INTO platform.backups (bytes) VALUES (${input.bytes})`;
    });
  }
}
