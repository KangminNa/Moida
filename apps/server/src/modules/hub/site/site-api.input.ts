import { BaseRequest, type RequestFields } from '../../platform';
import { HubMessageInput } from '../link/hub-message.input';
import type { SiteApiGiven } from './site-api';

const KEYS = ['id', 'site', 'name', 'what', 'plan'];
const PLAN = ['method', 'origin', 'path', 'body', 'slots', 'fields'];
const FILLS: Readonly<Record<string, readonly string[]>> = {
  fixed: ['is', 'value'],
  input: ['is', 'name', 'type', 'usual'],
  page: ['is', 'spot'],
  now: ['is'],
};
const PLAN_BYTES = 32_000;

/** 앱의 site.api { id, site, name, what, plan }. plan은 주소 모양 · 넣는 값 · 답의 칸 이름뿐이다 */
export class SiteApiInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly given: SiteApiGiven,
  ) {
    super();
  }

  static from(raw: unknown): SiteApiInput {
    return BaseRequest.read(raw, (f) => {
      HubMessageInput.only(f, raw, KEYS);
      const plan = f.optionalRecord('plan');
      if (JSON.stringify(plan).length > PLAN_BYTES) f.reject('plan', '32KB까지예요');
      else SiteApiInput.look(f.nested('plan'), plan);
      return new SiteApiInput(f.uuid('id'), {
        site: f.text('site', 253),
        name: f.text('name', 40),
        what: f.text('what', 120),
        plan,
      });
    });
  }

  private static look(f: RequestFields, raw: Readonly<Record<string, unknown>>): void {
    HubMessageInput.only(f, raw, PLAN);
    SiteApiInput.one(f, 'method', ['GET', 'POST']);
    const origin = f.text('origin', 300);
    if (!URL.canParse(origin) || !/^https?:/.test(origin) || new URL(origin).origin !== origin)
      f.reject('origin', 'https://mail.example.com처럼 적어요');
    if (!f.text('path', 1000).startsWith('/')) f.reject('path', '/로 시작해요');
    if (raw.body !== null) SiteApiInput.one(f, 'body', ['json', 'form']);
    const slots = (raw.slots ?? []) as unknown[];
    for (const [i, slot] of f.nestedList('slots', 100).entries()) {
      HubMessageInput.only(slot, slots[i], ['in', 'at', 'fill']);
      SiteApiInput.one(slot, 'in', ['path', 'query', 'header', 'body']);
      SiteApiInput.fill(slot, (slots[i] as { fill?: unknown } | null)?.fill);
    }
    for (const field of f.nestedList('fields', 60)) {
      field.text('at', 300);
      SiteApiInput.one(field, 'type', ['text', 'number', 'flag', 'list', 'group']);
    }
  }

  /** 요청의 칸을 채우는 법. page는 값이 아니라 자리다 */
  private static fill(slot: RequestFields, raw: unknown): void {
    const f = slot.nested('fill');
    const is = SiteApiInput.one(f, 'is', Object.keys(FILLS));
    HubMessageInput.only(f, raw, FILLS[is] ?? []);
    if (is === 'input') f.text('name', 45);
    if (is === 'page') {
      const spot = f.nested('spot');
      SiteApiInput.one(spot, 'from', ['cookie', 'meta', 'input', 'local', 'session']);
      spot.text('name', 200);
      const given = (raw as { spot?: unknown }).spot;
      HubMessageInput.only(spot, given, ['from', 'name', 'part', 'before']);
    }
  }

  private static one(f: RequestFields, name: string, among: readonly string[]): string {
    const value = f.text(name, 20);
    if (value && !among.includes(value)) f.reject(name, `${among.join(' · ')} 중 하나여야 해요`);
    return value;
  }
}

/** 앱의 site.api.off { id } */
export class SiteApiOffInput extends BaseRequest {
  private constructor(readonly id: string) {
    super();
  }

  static from(raw: unknown): SiteApiOffInput {
    return BaseRequest.read(raw, (f) => {
      HubMessageInput.only(f, raw, ['id']);
      return new SiteApiOffInput(f.uuid('id'));
    });
  }
}
