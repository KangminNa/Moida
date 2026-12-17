import { BaseRequest, type Unchecked } from '../../platform';
import type { HubRow } from '../hub.tables';
import { HubMessageInput } from '../link/hub-message.input';

// 허브 묶음의 입력 모양. 값이 목록 안인지 · 길이는 Hub의 RULES가 본다 (422)

/** 허브의 hello { name, os, arch, appVersion, hands, l2: { ready, model } } (연결마다 처음 한 번) */
export class HelloInput extends BaseRequest {
  private static readonly KEYS = ['name', 'os', 'arch', 'appVersion', 'hands', 'l2'];

  private constructor(
    readonly columns: Pick<
      Unchecked<HubRow>,
      'name' | 'os' | 'arch' | 'app_version' | 'hands' | 'l2_ready' | 'l2_model'
    >,
  ) {
    super();
  }

  static from(raw: unknown): HelloInput {
    return BaseRequest.read(raw, (f) => {
      HubMessageInput.only(f, raw, HelloInput.KEYS);
      const l2 = f.nested('l2');
      return new HelloInput({
        name: f.text('name', 80),
        os: f.text('os', 20),
        arch: f.text('arch', 20),
        app_version: f.text('appVersion', 40),
        hands: f.optionalTextList('hands', 4, 20) ?? [],
        l2_ready: l2.boolean('ready'),
        l2_model: l2.optionalText('model', 80),
      });
    });
  }
}

/** 허브의 state { l2: { ready, model } } (L2가 뜨거나 내려갈 때) */
export class HubStateInput extends BaseRequest {
  private constructor(
    readonly ready: boolean,
    readonly model: string | null,
  ) {
    super();
  }

  static from(raw: unknown): HubStateInput {
    return BaseRequest.read(raw, (f) => {
      HubMessageInput.only(f, raw, ['l2']);
      const l2 = f.nested('l2');
      return new HubStateInput(l2.boolean('ready'), l2.optionalText('model', 80));
    });
  }
}

/** 멈추기 · 풀기: 허브의 pause { paused }, 웹의 POST api/hubs/:id/pause { paused } */
export class HubPauseInput extends BaseRequest {
  private constructor(
    readonly hubId: string,
    readonly paused: boolean,
  ) {
    super();
  }

  static from(hubId: string, raw: unknown): HubPauseInput {
    return BaseRequest.read(raw, (f) => {
      HubMessageInput.only(f, raw, ['paused']);
      return new HubPauseInput(hubId, f.boolean('paused'));
    });
  }
}

/** PATCH api/hubs/:id { name } */
export class HubRenameInput extends BaseRequest {
  private constructor(
    readonly hubId: string,
    readonly name: string,
  ) {
    super();
  }

  static from(hubId: string, raw: unknown): HubRenameInput {
    return BaseRequest.read({ ...(raw as object), hubId }, (f) => {
      return new HubRenameInput(f.uuid('hubId'), f.text('name', 80));
    });
  }
}

/** 주소의 허브 id */
export class HubIdInput extends BaseRequest {
  private constructor(readonly hubId: string) {
    super();
  }

  static from(hubId: string): HubIdInput {
    return BaseRequest.read({ hubId }, (f) => new HubIdInput(f.uuid('hubId')));
  }
}
