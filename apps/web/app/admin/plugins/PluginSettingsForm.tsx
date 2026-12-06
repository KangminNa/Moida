'use client';

import { useId, useState } from 'react';
import type { Plugin, PluginSetting } from '../../_platform/types';

// 플러그인 설정 칸 (PluginsPanel에서 나눔). 목록 파일의 group(플러그인 API 0.29)이 있으면 그 이름으로 묶는다.
// 비밀값은 값 대신 넣었는지와 넣은 날만 보인다

/** 목록 파일 차례대로 묶음을 만든다. 묶음 이름이 없는 칸은 빈 이름의 묶음 */
function groupsOf(settings: readonly PluginSetting[]): [string, PluginSetting[]][] {
  const groups = new Map<string, PluginSetting[]>();
  for (const s of settings) groups.set(s.group, [...(groups.get(s.group) ?? []), s]);
  return [...groups];
}

/** 설정 칸: 바꾼 칸의 값만 들고 있다가 보낸다. 저장은 줄이 돌린다 (onSubmit) */
export function SettingsForm({
  plugin,
  busy,
  problem,
  onSubmit,
}: {
  plugin: Plugin;
  busy: boolean;
  problem: string | null;
  /** 저장. 됐으면 true */
  onSubmit: (values: Record<string, string>) => Promise<boolean>;
}) {
  const [values, setValues] = useState<Record<string, string>>({});

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (await onSubmit(values)) setValues({});
  }

  return (
    <form onSubmit={save} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {groupsOf(plugin.settings).map(([group, settings]) => {
        const fields = settings.map((s) => (
          <SettingField
            key={s.key}
            setting={s}
            value={values[s.key]}
            onChange={(v) => setValues({ ...values, [s.key]: v })}
          />
        ));
        return group ? (
          <fieldset key={group} className="setting-group">
            <legend>{group}</legend>
            {fields}
          </fieldset>
        ) : (
          fields
        );
      })}
      {problem && <p className="error">{problem}</p>}
      <button className="cta" type="submit" disabled={busy || Object.keys(values).length === 0}>
        <span>{busy ? '저장하는 중' : '설정 저장'}</span>
        <span className="arr">→</span>
      </button>
    </form>
  );
}

function SettingField({
  setting: s,
  value,
  onChange,
}: {
  setting: PluginSetting;
  value: string | undefined;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const label = `${s.label}${s.required ? ' *' : ''}`;
  if (s.type === 'boolean')
    return (
      <div className="field" style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <input
          id={id}
          type="checkbox"
          checked={(value ?? s.value) === 'true'}
          onChange={(e) => onChange(e.target.checked ? 'true' : 'false')}
        />
        <label htmlFor={id}>{label}</label>
      </div>
    );
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      {s.type === 'select' ? (
        <select
          id={id}
          className="input"
          value={value ?? s.value ?? ''}
          onChange={(e) => onChange(e.target.value)}
        >
          <option value="">(고르지 않음)</option>
          {s.options.map((o) => (
            <option key={o} value={o}>
              {o}
            </option>
          ))}
        </select>
      ) : s.type === 'textarea' ? (
        <textarea
          id={id}
          className="input"
          rows={4}
          value={value ?? s.value ?? ''}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        <input
          id={id}
          className="input"
          type={s.type === 'secret' ? 'password' : s.type === 'url' ? 'url' : 'text'}
          autoComplete="off"
          value={value ?? (s.type === 'secret' ? '' : (s.value ?? ''))}
          placeholder={
            s.type === 'secret' && s.isSet
              ? `넣음${s.setAt ? ` · ${s.setAt.slice(0, 10)}` : ''} (바꿀 때만 입력)`
              : s.type === 'url'
                ? 'https://example.com'
                : ''
          }
          onChange={(e) => onChange(e.target.value)}
        />
      )}
      {s.help && <small>{s.help}</small>}
    </div>
  );
}
