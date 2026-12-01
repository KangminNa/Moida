import { existsSync } from 'node:fs';
import { join } from 'node:path';

/**
 * 앱 라이브러리에 더하는 것 (목록 파일 client, 2026-11-28): 앱 코드의 moida.js에 붙는 브라우저 스크립트(file, client/ 안, 없어도 된다)와
 * 그것이 주는 이름(provides: moida.<모듈> · <moida-부품>). 켜졌고 앱이 선언한(moida.json의 modules) 플러그인의 것만 moida.js에 붙고
 * 앱 코드 일의 "쓸 수 있는 라이브러리"에 적힌다
 */
export interface PluginClient {
  readonly file: string | null;
  readonly provides: readonly string[];
}

/** 앱이 moida.json의 modules.<플러그인>에 적는 설정 칸 하나 (목록 파일 app.settings) */
export interface PluginAppSetting {
  readonly key: string;
  readonly label: string;
  /** text · bool · select */
  readonly type: string;
  readonly options: readonly string[];
  readonly help: string;
}

/**
 * 앱 모듈로서의 플러그인 (목록 파일 app, 플러그인 API 0.17, docs/스토어.md 15장): 앱마다 설정 칸(settings)과
 * 앱 하나의 하루 한도(limits: 이름 → 수)와 콘솔 앱 관리 › 모듈 탭이 부르는 사용량 동작(usage: api의 "GET /…/:app/…" 경로).
 * 앱 이름(provides)은 client가 이미 적는다 (두 번 적지 않는다)
 */
export interface PluginApp {
  readonly settings: readonly PluginAppSetting[];
  readonly limits: Readonly<Record<string, number>>;
  readonly usage: string | null;
  /**
   * 앱 관리에 더하는 탭 하나 (플러그인 API 0.23, 2026-12-01: email의 구독자 탭). page는 web/ 안의 화면이고,
   * 웹이 빌드할 때 넣어(scripts/sync-plugins.mjs) 켜진 플러그인의 것만 보인다. 화면은 { call, notify, appId, appName }을 받는다
   */
  readonly tab: { readonly name: string; readonly page: string } | null;
}

// 목록 파일의 client · app 읽기 (plugin-manifest.ts에서 나눔: 앱 쪽의 칸이 늘어서)
// biome-ignore lint/complexity/noStaticOnlyClass: 목록 파일의 앱 쪽 칸 읽기 한 곳
export class PluginAppSide {
  private static readonly PROVIDES = /^(moida\.[a-z][a-zA-Z0-9.]*|<moida-[a-z][a-z0-9-]*>)$/;
  private static readonly KEY = /^[a-z][a-zA-Z0-9]{0,39}$/;
  private static readonly TYPES = ['text', 'bool', 'select'];

  /** 목록 파일 client: file은 client/ 안의 .js, provides는 moida.<이름> · <moida-이름>의 목록 (1~20개) */
  static clientOf(raw: unknown, dir: string, problems: string[]): PluginClient | null {
    if (raw === undefined) return null;
    const c = (raw ?? {}) as Record<string, unknown>;
    const file = typeof c.file === 'string' ? c.file : null;
    if (
      c.file !== undefined &&
      (!file?.startsWith('client/') || !file.endsWith('.js') || !existsSync(join(dir, file)))
    )
      problems.push(`client.file이 client/ 안의 .js가 아니에요: ${String(c.file)}`);
    const provides = Array.isArray(c.provides) ? c.provides.map(String) : [];
    if (
      provides.length === 0 ||
      provides.length > 20 ||
      !provides.every((p) => PluginAppSide.PROVIDES.test(p))
    )
      problems.push('client.provides는 moida.<이름> · <moida-이름> 1~20개예요');
    return { file, provides };
  }

  /** 목록 파일 app: settings(칸 20개까지) · limits(하루 한도, 0 이상 정수) · usage(api에 있는 GET 경로) */
  static appOf(
    raw: unknown,
    api: ReadonlyMap<string, string>,
    dir: string,
    problems: string[],
  ): PluginApp | null {
    if (raw === undefined) return null;
    const a = (raw ?? {}) as Record<string, unknown>;
    const settings: PluginAppSetting[] = [];
    for (const [key, spec] of Object.entries((a.settings ?? {}) as Record<string, unknown>)) {
      const s = (spec ?? {}) as Record<string, unknown>;
      const type = typeof s.type === 'string' ? s.type : 'text';
      if (!PluginAppSide.KEY.test(key) || !PluginAppSide.TYPES.includes(type))
        problems.push(`app.settings.${key}: 이름은 영문 · 숫자, type은 text · bool · select예요`);
      settings.push({
        key,
        label: String(s.label ?? key),
        type,
        options: Array.isArray(s.options) ? s.options.map(String) : [],
        help: String(s.help ?? ''),
      });
    }
    if (settings.length > 20) problems.push('app.settings는 20개까지예요');
    const limits: Record<string, number> = {};
    for (const [key, value] of Object.entries((a.limits ?? {}) as Record<string, unknown>)) {
      if (!PluginAppSide.KEY.test(key) || !Number.isInteger(value) || (value as number) < 0)
        problems.push(`app.limits.${key}는 0 이상의 정수예요`);
      else limits[key] = value as number;
    }
    const usage = typeof a.usage === 'string' ? a.usage : null;
    if (a.usage !== undefined && (!usage?.startsWith('GET ') || !api.has(usage)))
      problems.push(`app.usage는 api에 적은 GET 경로예요: ${String(a.usage)}`);
    return { settings, limits, usage, tab: PluginAppSide.tabOf(a.tab, dir, problems) };
  }

  /** 목록 파일 app.tab: 이름(1~10자)과 web/ 안의 화면 (.tsx) */
  private static tabOf(
    raw: unknown,
    dir: string,
    problems: string[],
  ): { name: string; page: string } | null {
    if (raw === undefined) return null;
    const t = (raw ?? {}) as Record<string, unknown>;
    const name = typeof t.name === 'string' ? t.name.trim() : '';
    const page = typeof t.page === 'string' ? t.page : '';
    if (name.length < 1 || name.length > 10) problems.push('app.tab.name은 1~10자예요');
    if (!page.startsWith('web/') || !page.endsWith('.tsx') || !existsSync(join(dir, page)))
      problems.push(`app.tab.page가 web/ 안의 .tsx가 아니에요: ${page}`);
    return { name, page };
  }
}
