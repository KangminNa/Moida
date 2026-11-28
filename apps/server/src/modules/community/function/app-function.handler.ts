import { Injectable } from '@nestjs/common';
import { BaseHandler, type DomainEvent, SystemActor } from '../../platform';
import { FunctionsShownInput, RowChangedInput } from './app-function.input';
import { AppFunctionService } from './app-function.service';
import { FunctionCallService } from './function-call.service';

// 앱의 보이는 버전이 바뀌면 (blog.app_code.shown) 그 버전이 선언한 함수 · 나갈 주소 · 비밀 이름 · 코드에 맞춘다 (docs/앱함수.md 2장).
// 앱 데이터의 표와 같은 이벤트를 받는다: blog의 코드를 읽지 않는다. 두 번 받아도 같다 (옛 버전은 넘긴다)
@Injectable()
export class AppFunctionsShownHandler extends BaseHandler {
  static readonly TOPIC = 'blog.app_code.shown';

  constructor(private readonly functions: AppFunctionService) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    await this.functions.apply(
      new SystemActor(),
      event.spaceId,
      FunctionsShownInput.from(event.data),
    );
  }
}

// 지운 앱 (blog.app.changed, deleted)의 함수 묶음과 비밀값을 지운다: 스케줄이 더 돌지 않게. 두 번 받아도 같다
@Injectable()
export class AppFunctionsRemovedHandler extends BaseHandler {
  static readonly TOPIC = 'blog.app.changed';

  constructor(private readonly functions: AppFunctionService) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    const { appId, deleted } = event.data as { appId?: unknown; deleted?: unknown };
    if (deleted !== true || typeof appId !== 'string') return;
    await this.functions.dropApp(new SystemActor(), appId);
  }
}

// 회원이 앱 데이터의 줄을 넣거나 고쳤다 (community.app_data.changed): 그 바뀜을 듣는 함수(on)를 부른다 (docs/앱함수.md 4장).
// 함수가 실패해도 이벤트는 끝낸다 (호출 기록에 남는다): 다시 받으면 함수를 두 번 부르게 된다
@Injectable()
export class AppDataChangedHandler extends BaseHandler {
  static readonly TOPIC = 'community.app_data.changed';

  constructor(private readonly calls: FunctionCallService) {
    super();
  }

  async handle(event: DomainEvent): Promise<void> {
    await this.calls.rowChanged(new SystemActor(), RowChangedInput.from(event.data));
  }
}
