import { Injectable } from '@nestjs/common';
import {
  Actor,
  type ApprovedActor,
  type ApprovedCall,
  BaseCapability,
  type CapabilityEffect,
} from '../../platform';
import { AppCode } from './app-code';
import { AppCodeService } from './app-code.service';

// 앱 코드의 확인 대기 버전 공개 (스토어 1-6b → Moida 2 S1 능력). 승인은 서버만 올린다 (대화의 make 일이 만든 버전을 결과 카드에,
// task AppCodeCardService.offerAppCode): 도구로 열지 않는다. 대상은 앱, 판은 버전 번호.
// 이미 보이면 그대로라 두 번 실행해도 같다. 작업에 묶이지 않은 결재라 결과를 task에 돌려주지 않는다
@Injectable()
export class AppCodeShowCapability extends BaseCapability<null> {
  readonly name = AppCode.SHOW_ACTION;
  readonly effects: readonly CapabilityEffect[] = ['publish'];
  readonly scope = Actor.WRITE;
  readonly inputSchema = { properties: {} };
  override readonly exposed = false;

  constructor(private readonly codes: AppCodeService) {
    super();
  }

  input(): null {
    return null;
  }

  override async runApproved(actor: ApprovedActor, call: ApprovedCall): Promise<void> {
    await this.codes.showApproved(actor, call.target.id, call.target.version);
  }
}
