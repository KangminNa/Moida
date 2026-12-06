import { type ReactNode, useId, useState } from 'react';

// 메일 화면의 설정 묶음 하나 (콘솔 U3 2026-12-06): 바꾼 칸만 들고 있다가 [저장]으로 보낸다.
// 값은 콘솔이 넘긴 설정(props.settings)에서 읽고, 비밀 칸은 값 없이 "넣음 · 날짜"만 보인다.
// 화면은 react와 이 폴더만 가져온다

/** 콘솔이 넘기는 설정 (apps/web의 PackageSettings와 같은 모양) */
export type Settings = {
  values: Record<string, string>;
  secrets: Record<string, boolean>;
  secretsAt: Record<string, string | null>;
  version: number;
  busy: boolean;
  problem: string | null;
  save(changes: Record<string, string>): Promise<boolean>;
  action(name: string): Promise<{ ok: true; data: unknown } | { ok: false; message: string }>;
};

/** 칸 하나: 이름 · 종류 · 안내 · 빈 칸일 때 보일 기본값 */
export type Field = {
  key: string;
  label: string;
  type: 'text' | 'secret' | 'boolean' | 'textarea' | 'color' | 'number';
  help?: string;
  placeholder?: string;
};

function Input({
  field,
  value,
  settings,
  onChange,
}: {
  field: Field;
  value: string;
  settings: Settings;
  onChange: (value: string) => void;
}) {
  const id = useId();
  if (field.type === 'boolean')
    return (
      <div className="field" style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <input
          id={id}
          type="checkbox"
          checked={value === 'true'}
          onChange={(e) => onChange(e.target.checked ? 'true' : 'false')}
        />
        <label htmlFor={id}>{field.label}</label>
        {field.help && <small>{field.help}</small>}
      </div>
    );
  const at = settings.secretsAt[field.key];
  const secretSet = field.type === 'secret' && settings.secrets[field.key];
  return (
    <div className="field">
      <label htmlFor={id}>
        {field.label}
        {secretSet && <small> · 넣음{at ? ` · ${at.slice(0, 10)}` : ''}</small>}
      </label>
      {field.type === 'textarea' ? (
        <textarea
          id={id}
          className="input"
          rows={3}
          value={value}
          placeholder={field.placeholder}
          onChange={(e) => onChange(e.target.value)}
        />
      ) : (
        <div className="row">
          {field.type === 'color' && (
            <input
              type="color"
              aria-label={`${field.label} 고르기`}
              value={/^#[0-9a-f]{6}$/i.test(value) ? value : (field.placeholder ?? '#4f5bd5')}
              onChange={(e) => onChange(e.target.value)}
            />
          )}
          <input
            id={id}
            className="input"
            type={field.type === 'secret' ? 'password' : 'text'}
            inputMode={field.type === 'number' ? 'numeric' : undefined}
            autoComplete="off"
            value={value}
            placeholder={secretSet ? '바꿀 때만 입력' : field.placeholder}
            onChange={(e) => onChange(e.target.value)}
          />
        </div>
      )}
      {field.help && <small>{field.help}</small>}
    </div>
  );
}

/** 설정 묶음: 칸들과 [저장], 묶음마다 더 붙는 것(extra: 시험 메일 · 미리 보기) */
export function MailSection({
  title,
  note,
  fields,
  settings,
  onDraft,
  extra,
}: {
  title: string;
  note?: string;
  fields: readonly Field[];
  settings: Settings;
  /** 바꾼 칸이 바뀔 때 (미리 보기가 따라 그린다) */
  onDraft?: (draft: Record<string, string>) => void;
  extra?: ReactNode;
}) {
  const [draft, setDraft] = useState<Record<string, string>>({});
  const changed = Object.keys(draft).length > 0;

  function change(key: string, value: string) {
    const next = { ...draft, [key]: value };
    setDraft(next);
    onDraft?.(next);
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!(await settings.save(draft))) return;
    setDraft({});
    onDraft?.({});
  }

  return (
    <form className="panel stack" aria-label={title} onSubmit={save}>
      <b>{title}</b>
      {note && <small className="note">{note}</small>}
      {fields.map((f) => (
        <Input
          key={f.key}
          field={f}
          settings={settings}
          value={draft[f.key] ?? (f.type === 'secret' ? '' : (settings.values[f.key] ?? ''))}
          onChange={(v) => change(f.key, v)}
        />
      ))}
      <div className="row">
        <button type="submit" className="cta small" disabled={!changed || settings.busy}>
          {settings.busy && changed ? '저장 중' : '저장'}
        </button>
        {changed && (
          <button
            type="button"
            className="ghost small"
            onClick={() => {
              setDraft({});
              onDraft?.({});
            }}
          >
            되돌리기
          </button>
        )}
      </div>
      {extra}
    </form>
  );
}
