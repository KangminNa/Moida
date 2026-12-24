import { RuleViolation, ValueList } from '../../platform';
import { APP_NOTE_OS, type AppNoteOs } from '../hub.tables';

/** 사용법의 자리: 앱이면 os · app, 사이트면 site만 */
export interface AppPlace {
  readonly os: AppNoteOs;
  readonly app: string;
  readonly site: string;
}

// 사용법 하나가 붙는 자리 (V3b 2026-12-22, docs/허브.md 5r장): OS와 앱마다 하나, 브라우저 안은 사이트마다 하나
// biome-ignore lint/complexity/noStaticOnlyClass: 자리의 규칙 한 곳 (상태 없음)
export class AppPlacePolicy {
  private static readonly HOST =
    /^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+([a-z]{2,63}|xn--[a-z0-9-]{1,59})$/;
  private static readonly APP = /^[\p{L}\p{N} ._+-]{1,100}$/u;

  /** 셈에 쓸 이름만: 사이트면 사이트, 아니면 앱. 이름 모양이 아니면 비운다 */
  static nameOf(app: unknown, site: unknown): { app?: string; site?: string } {
    const [name, host] = [app, site].map((v) => (typeof v === 'string' ? v.toLowerCase() : ''));
    if (host && AppPlacePolicy.HOST.test(host)) return { site: host };
    return name && AppPlacePolicy.APP.test(name) ? { app: name } : {};
  }

  /** 앱이 보낸 이름을 자리로. app · site 가운데 하나만 있어야 한다. os는 그 컴퓨터의 것 */
  static of(os: string, app: string, site: string): AppPlace {
    if ((app === '') === (site === '')) throw new RuleViolation('app이나 site 하나만 있어야 해요');
    if (site !== '') {
      const host = site.toLowerCase();
      if (!AppPlacePolicy.HOST.test(host)) throw new RuleViolation('사이트 이름이 아니에요');
      return { os: '', app: '', site: host };
    }
    const name = app.toLowerCase();
    if (!AppPlacePolicy.APP.test(name)) throw new RuleViolation('앱 이름이 아니에요');
    if (!ValueList.has(APP_NOTE_OS, os) || os === '') throw new RuleViolation('모르는 OS예요');
    return { os, app: name, site: '' };
  }
}
