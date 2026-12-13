import { Injectable, type OnModuleInit } from '@nestjs/common';
import { CoreWorkers } from '../platform';
import { SelfFixHandler } from './self-fix/self-fix.handler';
import { SelfFixJob } from './self-fix/self-fix.job';
import { SelfFixQuery } from './self-fix/self-fix.query';
import { SelfFixService } from './self-fix/self-fix.service';
import { Task } from './task/task';

// Moida 고치기 (2026-12-12)를 모듈에 잇는다: 실패한 일을 오류로 모으고(SelfFixHandler),
// 10분마다 고치기를 켠 프로젝트에 모인 오류를 Moda의 일 self_fix로 맡긴다(SelfFixJob)
@Injectable()
export class TaskSelfFix implements OnModuleInit {
  static readonly PROVIDERS = [
    TaskSelfFix,
    SelfFixQuery,
    SelfFixService,
    SelfFixJob,
    SelfFixHandler,
  ] as const;

  constructor(
    private readonly workers: CoreWorkers,
    private readonly failed: SelfFixHandler,
    private readonly job: SelfFixJob,
  ) {}

  onModuleInit(): void {
    this.workers.on(Task.CHANGED, this.failed);
    this.workers.every(this.job, SelfFixJob.EVERY_MS);
  }
}
