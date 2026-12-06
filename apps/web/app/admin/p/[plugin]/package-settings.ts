'use client';

import { api, describe } from '../../../_lib/client-api';
import { useAction } from '../../../_lib/use-action';
import { usePlugins } from '../../../_platform/live';
import type { PluginActionResult } from '../../../_platform/types';
import type { PackageSettings } from '../../../_plugins/package-types';

// 패키지 화면에 넘길 설정 (플러그인 API 0.29 콘솔 U3): 플러그인 목록을 읽어 그 패키지의 칸만 고르고,
// 저장은 플러그인 설정 API(PUT /api/plugins/<이름>/settings)에 본 version과 함께 보낸다. 409는 useAction이 다시 읽는다
export function usePackageSettings(plugin: string): PackageSettings | null {
  const plugins = usePlugins();
  const action = useAction();
  const found = plugins.data?.plugins.find((p) => p.name === plugin);
  if (!found) return null;
  const values: Record<string, string> = {};
  const secrets: Record<string, boolean> = {};
  const secretsAt: Record<string, string | null> = {};
  for (const s of found.settings) {
    if (s.type === 'secret') {
      secrets[s.key] = s.isSet;
      secretsAt[s.key] = s.setAt;
    } else if (s.value !== null) values[s.key] = s.value;
  }
  return {
    values,
    secrets,
    secretsAt,
    version: found.settingsVersion,
    busy: action.busy !== null,
    problem: action.problem,
    async save(changes) {
      const reply = await action.run(
        'save',
        () =>
          api('PUT', `/api/plugins/${plugin}/settings`, {
            values: changes,
            version: found.settingsVersion,
          }),
        {
          done: '설정을 저장했어요',
          reload: plugins.reload,
          conflict: '그 사이 바뀐 설정이에요. 다시 읽었어요',
        },
      );
      return reply?.ok === true;
    },
    async action(name) {
      const reply = await action.run(name, () =>
        api<PluginActionResult>('POST', `/api/plugins/${plugin}/actions/${name}`),
      );
      if (!reply) return { ok: false, message: '앞 동작이 끝난 뒤 다시 눌러 주세요' };
      if (!reply.ok) return { ok: false, message: describe(reply.error) };
      return reply.data.ok
        ? { ok: true, data: reply.data }
        : { ok: false, message: reply.data.message };
    },
  };
}
