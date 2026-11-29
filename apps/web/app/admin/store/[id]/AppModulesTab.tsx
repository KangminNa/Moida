'use client';

import type { AdminApp } from '../../../_blog/types';
import { api } from '../../../_lib/client-api';
import { useAction } from '../../../_lib/use-action';
import { useLiveValue } from '../../../_lib/use-live';
import type { Plugin, PluginList } from '../../../_platform/types';

/**
 * 플러그인의 사용량 동작이 돌려주는 모양 (목록 파일 app.usage, 플러그인 API 0.17). 플러그인 응답이라 서버 view 타입이 없다.
 * switches (2026-11-29): 관리자만 바꾸는 앱마다의 스위치 (누르면 POST /api/p/<플러그인>/<path> { on })
 */
type ModuleUsage = {
  lines: { label: string; value: number }[];
  switches?: { key: string; label: string; on: boolean; help: string; path: string }[];
};

const TOPICS: readonly string[] = ['blog.app_code.*', 'platform.plugin.changed'];

function stateOf(plugin: Plugin | undefined): string {
  if (!plugin) return '없는 플러그인';
  if (!plugin.module) return '앱 모듈이 아님';
  if (!plugin.enabled) return '꺼짐 (설정 › 플러그인에서 켜기)';
  return plugin.active ? '켜짐' : '동작하지 못함';
}

// 앱 관리 › 모듈 (2026-11-28, docs/스토어.md 15장): 이 앱이 moida.json의 modules에 붙인 플러그인과 앱마다 설정 · 하루 한도 · 사용량.
// 모듈은 앱 코드에서 붙인다 (여기서 고치지 않는다). 선언하지 않은 옛 앱은 켜진 플러그인이 모두 붙는다
export function AppModulesTab({ app }: { app: AdminApp }) {
  const plugins = useLiveValue('plugins', () => api<PluginList>('GET', '/api/plugins'), TOPICS);
  const all = plugins.data?.plugins ?? null;
  const declared = app.modules;
  const names = declared ?? (all ?? []).filter((p) => p.module && p.active).map((p) => p.name);

  return (
    <section className="stack" aria-label="모듈">
      <p className="note">
        {declared
          ? '앱 코드의 moida.json(modules)에 적은 모듈만 moida.js에 붙어요. 바꾸려면 앱 코드를 고쳐요'
          : 'moida.json에 modules가 없는 앱이라 켜진 모듈이 모두 붙어요. 앱 코드에 modules를 적으면 그것만 붙어요'}
      </p>
      {plugins.error && <p className="error">{plugins.error}</p>}
      {all === null && !plugins.error && <p className="label-mono loading">불러오는 중…</p>}
      {all !== null && names.length === 0 && <p className="rows-empty">붙인 모듈이 없어요</p>}
      {all !== null && names.length > 0 && (
        <ul className="list">
          {names.map((name) => (
            <ModuleRow
              key={name}
              app={app}
              name={name}
              plugin={all.find((p) => p.name === name)}
              values={app.moduleSettings[name] ?? {}}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function ModuleRow({
  app,
  name,
  plugin,
  values,
}: {
  app: AdminApp;
  name: string;
  plugin: Plugin | undefined;
  values: Readonly<Record<string, string | number | boolean>>;
}) {
  const module = plugin?.module ?? null;
  const usagePath = module?.usage?.replace(/^GET \//, '').replace(':app', app.id) ?? null;
  const limits = Object.entries(module?.limits ?? {});
  const settings = module?.settings ?? [];
  return (
    <li className="panel stack">
      <div className="row">
        <b>{name}</b>
        <span className="label-mono">{stateOf(plugin)}</span>
      </div>
      {module && module.provides.length > 0 && (
        <p className="muted">앱에서: {module.provides.join(' · ')}</p>
      )}
      {settings.length > 0 && (
        <dl className="kv">
          {settings.map((s) => (
            <div key={s.key}>
              <dt>{s.label}</dt>
              <dd>{values[s.key] === undefined ? '기본값' : String(values[s.key])}</dd>
            </div>
          ))}
        </dl>
      )}
      {limits.length > 0 && (
        <p className="muted">한도: {limits.map(([k, v]) => `${k} ${v}`).join(' · ')}</p>
      )}
      {usagePath && plugin?.active && <ModuleUsageLine plugin={name} path={usagePath} />}
    </li>
  );
}

/** 사용량 한 줄과 스위치: 플러그인의 사용량 동작(/api/p/<플러그인>/<app.usage>)이 준 { lines, switches } */
function ModuleUsageLine({ plugin, path }: { plugin: string; path: string }) {
  const usage = useLiveValue(
    `module-usage:${plugin}:${path}`,
    () => api<ModuleUsage>('GET', `/api/p/${plugin}/${path}`),
    TOPICS,
  );
  const flip = useAction();
  if (usage.error) return <p className="error">{usage.error}</p>;
  if (!usage.data) return null;

  async function toggle(s: NonNullable<ModuleUsage['switches']>[number]) {
    if (s.on && !window.confirm(`${s.label}을 끌까요? 아직 보내지 않은 것은 보내지 않아요`)) return;
    await flip.run(
      `switch:${s.key}`,
      () => api('POST', `/api/p/${plugin}/${s.path}`, { on: !s.on }),
      {
        reload: usage.reload,
      },
    );
  }

  return (
    <>
      <p>{usage.data.lines.map((l) => `${l.label} ${l.value.toLocaleString()}`).join(' · ')}</p>
      {(usage.data.switches ?? []).map((s) => (
        <label key={s.key} className="field">
          <span>
            <input
              type="checkbox"
              checked={s.on}
              disabled={flip.busy !== null}
              onChange={() => toggle(s)}
            />{' '}
            {s.label}
          </span>
          <small>{s.help}</small>
        </label>
      ))}
      {flip.problem && <p className="error">{flip.problem}</p>}
    </>
  );
}
