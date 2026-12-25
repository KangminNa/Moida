import { Controller, Get } from '@nestjs/common';
import type { Actor } from '../base/actor';
import { CurrentActor } from '../http/current-actor';
import { BackupQuery } from './backup.query';
import type { BackupLastView } from './backup.view';

// GET api/backups/last (관리자만): 마지막 전체 백업의 때와 크기. 백업 자체는 서버에서 scripts/backup.sh로 한다
@Controller('api/backups')
export class BackupController {
  constructor(private readonly backups: BackupQuery) {}

  @Get('last')
  last(@CurrentActor() actor: Actor): Promise<BackupLastView> {
    return this.backups.last(actor);
  }
}
