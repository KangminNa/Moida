import { serverRaw } from '../_lib/server-api';
import type { PluginPublicSettings } from '../_platform/types';
import { CLIENTS } from '../_plugins/clients.generated';

// 플러그인의 앱 라이브러리 조각 (2026-11-28, 목록 파일 client.file): 켜진 플러그인의 브라우저 스크립트를 moida.js 뒤에 붙인다.
// 켜졌는지는 지도 설정(map-config.ts)과 같은 길로 안다: 그 플러그인의 공개 설정을 읽어 받으면 켜진 것, 못 받으면(꺼짐 · 서버에 못 닿음) 뺀다.
// 조각마다 함수 하나로 감싸 window.moida와 그 플러그인의 공개 설정(비밀 칸은 서버가 빼고 준다), 그 플러그인의 API를 부르는 api(method, 경로, 본문)를
// 넘긴다 (플러그인 API 0.17: /api/p/<플러그인>/<경로>, 공통 앱 도메인이면 x-moida-app). 30초 기억한다 (앱 화면마다 부르므로).
// 앱 모듈 (2026-11-28, docs/스토어.md 15장): 앱이 moida.json의 modules에 적은 플러그인만 붙인다. 적지 않은 옛 앱(null)은 켜진 것 모두

const KEEP_MS = 30_000;

let known: { at: number; parts: readonly { plugin: string; part: string }[] } | null = null;

/** 켜진 플러그인의 조각들 (moida.js에 그대로 이어 붙일 글자). modules: 앱이 선언한 모듈 (null이면 모두) */
export async function pluginClients(modules: readonly string[] | null): Promise<readonly string[]> {
  if (CLIENTS.length === 0) return [];
  if (!known || Date.now() - known.at >= KEEP_MS) {
    const parts: { plugin: string; part: string }[] = [];
    for (const client of CLIENTS) {
      const settings = await settingsOf(client.plugin);
      if (settings)
        parts.push({
          plugin: client.plugin,
          part: clientPart(client.plugin, client.source, settings),
        });
    }
    known = { at: Date.now(), parts };
  }
  return known.parts
    .filter((p) => modules === null || modules.includes(p.plugin))
    .map((p) => p.part);
}

/** 조각 하나: 한 플러그인의 스크립트가 다른 것을 깨지 않게 따로 감싸고, 설정 JSON의 '<'는 글자로 바꿔 </script>로 끝나지 않게 */
export function clientPart(
  plugin: string,
  source: string,
  settings: Readonly<Record<string, unknown>>,
): string {
  const json = JSON.stringify(settings).replace(/</g, '\\u003c');
  const name = JSON.stringify(plugin);
  return `try {\n((moida, settings, api) => {\n${source}\n})(window.moida, ${json}, window.moida.plugin(${name}));\n} catch (error) {\n  console.error(error);\n}`;
}

/** 공개 앱이 선언한 모듈 (서버의 PublicAppView.modules). 선언하지 않았거나 모르는 앱이면 null (켜진 것 모두) */
export async function modulesOf(slug: string): Promise<readonly string[] | null> {
  const res = await serverRaw(`/api/apps/by-slug/${encodeURIComponent(slug)}`);
  if (!res?.ok) return null;
  const body = (await res.json().catch(() => null)) as { modules?: unknown } | null;
  return Array.isArray(body?.modules) ? body.modules.map(String) : null;
}

async function settingsOf(plugin: string): Promise<Record<string, unknown> | null> {
  const res = await serverRaw(`/api/plugins/${encodeURIComponent(plugin)}/settings`);
  if (!res?.ok) return null;
  const body = (await res.json().catch(() => null)) as PluginPublicSettings | null;
  return body ? { ...(body.settings ?? {}) } : null;
}
