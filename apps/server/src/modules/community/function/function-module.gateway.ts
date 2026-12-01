import { Injectable } from '@nestjs/common';
import { BaseGateway, PackageService } from '../../platform';

// 앱 함수가 붙인 모듈을 부르는 길 (moida.module(플러그인).동작, 2026-11-29, docs/앱함수.md 4장).
// 모듈은 플러그인이라 community 밖이다: platform의 기능 패키지 입구에 앱 화면과 같은 방문자의 눈으로 맡긴다.
// 곳(place)은 앱마다 하나라 플러그인의 곳마다 한도가 그 앱의 함수 호출을 함께 센다. 오류는 플러그인의 것을 그대로 둔다
@Injectable()
export class FunctionModuleGateway extends BaseGateway {
  protected readonly name = '앱 모듈';

  constructor(private readonly packages: PackageService) {
    super();
  }

  run(
    appId: string,
    appSpaceId: string,
    plugin: string,
    action: string,
    input: object,
  ): Promise<unknown> {
    return this.packages.callNamed(plugin, action, input, `app-fn:${appId}`, appId, appSpaceId);
  }
}
