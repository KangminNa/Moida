import { BaseRequest, type RequestFields } from '../../platform';

/** 사이트 더하기 { name?, url }. 이름을 비우면 주소의 호스트 */
export class AddSiteInput extends BaseRequest {
  private constructor(
    /** 웹이 고른 컴퓨터. 앱이 더하면 null (자기 컴퓨터) */
    readonly hubId: string | null,
    readonly name: string,
    readonly url: string,
  ) {
    super();
  }

  static from(hubId: string, raw: unknown): AddSiteInput {
    const id = BaseRequest.read({ id: hubId }, (f) => f.uuid('id'));
    return BaseRequest.read(raw, (f) => AddSiteInput.of(id, f));
  }

  static fromApp(raw: unknown): AddSiteInput {
    return BaseRequest.read(raw, (f) => AddSiteInput.of(null, f));
  }

  private static of(hubId: string | null, f: RequestFields): AddSiteInput {
    return new AddSiteInput(hubId, f.optionalText('name', 40) ?? '', f.text('url', 2000));
  }
}

export class SiteIdInput extends BaseRequest {
  private constructor(readonly siteId: string) {
    super();
  }

  static from(siteId: string): SiteIdInput {
    return BaseRequest.read({ siteId }, (f) => new SiteIdInput(f.uuid('siteId')));
  }

  static fromApp(raw: unknown): SiteIdInput {
    return BaseRequest.read(raw, (f) => new SiteIdInput(f.uuid('site_id')));
  }
}
