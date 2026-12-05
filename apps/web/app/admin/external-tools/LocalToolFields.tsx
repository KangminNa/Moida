'use client';

import { useId } from 'react';

/** 로컬(npm) 커넥터의 칸 (서버 LocalMcp의 규칙과 같은 한도) */
export type LocalFields = {
  package: string;
  /** 인수: 한 줄에 하나 */
  args: string;
  /** 환경 변수 이름: 공백 · 쉼표로 나눔 */
  envNames: string;
  /** 넣을 값 (만들 때만, 이름마다) */
  env: Readonly<Record<string, string>>;
};

const PACKAGE_MAX = 214;
const ENV_VALUE_MAX = 4000;

/** 칸의 글 → 보낼 값 */
export function localBody(fields: LocalFields, withEnv: boolean) {
  const envNames = namesOf(fields.envNames);
  const env = Object.fromEntries(
    envNames.flatMap((n) => (fields.env[n] ? [[n, fields.env[n]]] : [])),
  );
  return {
    package: fields.package.trim(),
    args: fields.args
      .split('\n')
      .map((a) => a.trim())
      .filter((a) => a !== ''),
    envNames,
    ...(withEnv && Object.keys(env).length > 0 ? { env } : {}),
  };
}

export function namesOf(text: string): string[] {
  return [...new Set(text.split(/[\s,]+/).filter((n) => n !== ''))];
}

// 로컬(npm) MCP 커넥터의 칸 (검색 S8 (a)): 내 컴퓨터 러너가 npm 패키지 하나를 npx로 띄운다.
// 버전은 정확히 (예: @scope/server@1.2.3), 처음 확인한 integrity와 다르면 러너가 띄우지 않는다.
// 환경 변수 값은 만들 때나 목록의 "환경 변수 넣기"로 넣고, 서버가 잠가 다시 보이지 않는다
export function LocalToolFields({
  fields,
  creating,
  onChange,
}: {
  fields: LocalFields;
  /** 만들 때만 값 칸을 보인다 */
  creating: boolean;
  onChange: (next: LocalFields) => void;
}) {
  const id = useId();
  const set = (more: Partial<LocalFields>) => onChange({ ...fields, ...more });
  return (
    <>
      <div className="field">
        <label htmlFor={`${id}-package`}>npm 패키지</label>
        <input
          id={`${id}-package`}
          className="input mono"
          value={fields.package}
          required
          maxLength={PACKAGE_MAX}
          placeholder="@scope/server@1.2.3"
          aria-describedby={`${id}-package-help`}
          onChange={(e) => set({ package: e.target.value })}
        />
        <small id={`${id}-package-help`}>
          이름@정확한 버전. 내 컴퓨터 러너만 띄움 (서버 러너 · 코드 칸은 안 띄움). 버전을 바꾸면
          다시 확인
        </small>
      </div>
      <div className="field">
        <label htmlFor={`${id}-args`}>인수</label>
        <textarea
          id={`${id}-args`}
          className="input mono"
          rows={2}
          value={fields.args}
          placeholder="한 줄에 하나"
          onChange={(e) => set({ args: e.target.value })}
        />
      </div>
      <div className="field">
        <label htmlFor={`${id}-env-names`}>환경 변수 이름</label>
        <input
          id={`${id}-env-names`}
          className="input mono"
          value={fields.envNames}
          placeholder="API_KEY"
          aria-describedby={`${id}-env-help`}
          onChange={(e) => set({ envNames: e.target.value })}
        />
        <small id={`${id}-env-help`}>
          대문자 · 숫자 · _, 공백으로 나눔. 이름을 바꾸면 넣은 값은 다시 넣음
        </small>
      </div>
      {creating &&
        namesOf(fields.envNames).map((name) => (
          <div className="field" key={name}>
            <label htmlFor={`${id}-env-${name}`}>{name}</label>
            <input
              id={`${id}-env-${name}`}
              className="input"
              type="password"
              autoComplete="off"
              maxLength={ENV_VALUE_MAX}
              value={fields.env[name] ?? ''}
              onChange={(e) => set({ env: { ...fields.env, [name]: e.target.value } })}
            />
          </div>
        ))}
    </>
  );
}

/** 목록의 "환경 변수 넣기": 정한 이름마다 값 (저장은 패널이 돌린다) */
export function LocalEnvForm({
  names,
  busy,
  onSubmit,
  onEdit,
}: {
  names: readonly string[];
  busy: boolean;
  onSubmit: (env: Record<string, string>) => void;
  onEdit: () => void;
}) {
  const id = useId();
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        onSubmit(Object.fromEntries(names.map((n) => [n, String(data.get(n) ?? '')])));
      }}
    >
      {names.map((name) => (
        <div className="field" key={name}>
          <label htmlFor={`${id}-${name}`}>{name}</label>
          <input
            id={`${id}-${name}`}
            name={name}
            className="input"
            type="password"
            autoComplete="off"
            required
            maxLength={ENV_VALUE_MAX}
            onChange={onEdit}
          />
        </div>
      ))}
      <div className="row">
        <button type="submit" className="cta small" disabled={busy}>
          저장
        </button>
      </div>
    </form>
  );
}
