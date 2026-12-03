import { Injectable } from '@nestjs/common';
import {
  Actor,
  type ApprovedActor,
  type ApprovedCall,
  BaseCapability,
  type CapabilityEffect,
} from '../../platform';
import { App } from './app';
import { AppService } from './app.service';

// 관리자가 대화에서 요청한 배포 (2026-11-24, 원칙 7의 예외 → Moida 2 S1 능력). task가 관리자의 말을 확인하고 바로 승인한
// 결재로만 온다: 도구로 열지 않는다. 승인에 실린 범위(payload.scope)가 ship이면 앱을 공개로 바꾸고, edit이면 할 일이 없다
// (새 버전의 반영은 task가 코드 공개를 바로 승인한다). 작업에 묶이지 않은 결재라 결과를 돌려주지 않는다. 두 번 실행해도 같다
@Injectable()
export class AppPublishCapability extends BaseCapability<null> {
  readonly name = App.PUBLISH_ACTION;
  readonly effects: readonly CapabilityEffect[] = ['publish'];
  readonly scope = Actor.WRITE;
  readonly inputSchema = { properties: {} };
  override readonly exposed = false;

  constructor(private readonly apps: AppService) {
    super();
  }

  input(): null {
    return null;
  }

  override async runApproved(actor: ApprovedActor, call: ApprovedCall): Promise<void> {
    await this.apps.publishApproved(actor, call.target.id, call.payload?.scope === 'ship');
  }
}
