'use client';

import { type FormEvent, useId, useState } from 'react';
import { PROJECT_DEPLOY_LABELS } from '../../../_task/labels';
import type { Project } from '../../../_task/types';
import { SaveButton } from '../../../_ui/SaveButton';

/** 칸의 한도 (서버 Project의 값과 같다) */
const NAME_MAX = 60;
const DESCRIPTION_MAX = 200;
const MAP_MAX = 20000;
const STACK_MAX = 12;
const COMMANDS_MAX = 12;

/** 고칠 때 보내는 본문 (PATCH /api/projects/:id). version은 패널이 붙인다 */
export type ProjectChanges = {
  name?: string;
  description: string;
  map: string;
  stack: string[];
  commands: Record<string, string>;
  deploy?: string;
  selfFix?: boolean;
};

/** "이름: 명령" 줄들 → { 이름: 명령 }. 이름 없는 줄 · 빈 줄은 뺀다 */
function commandsOf(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const at = line.indexOf(':');
    if (at <= 0) continue;
    const name = line.slice(0, at).trim();
    const command = line.slice(at + 1).trim();
    if (name && command) out[name] = command;
  }
  return out;
}

// 프로젝트 고치기 (docs/운영.md 13.2): 설명 · 스택 · 명령 · 지도, 저장소 프로젝트는 이름 · 배포까지.
// 앱 프로젝트의 이름 · 주소 · 배포는 앱을 따른다 (앱 관리에서 바꾼다). 보낼 본문만 만들고 저장은 패널이 한다
export function ProjectForm({
  project,
  busy,
  saved,
  problem,
  onSubmit,
}: {
  project: Project;
  busy: boolean;
  saved: boolean;
  problem: string | null;
  onSubmit: (changes: ProjectChanges) => void;
}) {
  const id = useId();
  const repo = project.kind === 'repo';
  const [name, setName] = useState(project.name);
  const [description, setDescription] = useState(project.description);
  const [stack, setStack] = useState(project.stack.join(', '));
  const [commands, setCommands] = useState(
    Object.entries(project.commands)
      .map(([k, v]) => `${k}: ${v}`)
      .join('\n'),
  );
  const [deploy, setDeploy] = useState<string>(project.deploy);
  const [map, setMap] = useState(project.map);
  const [selfFix, setSelfFix] = useState(project.selfFix);

  function submit(event: FormEvent) {
    event.preventDefault();
    onSubmit({
      ...(repo ? { name: name.trim(), deploy, selfFix } : {}),
      description: description.trim(),
      map,
      stack: stack
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
      commands: commandsOf(commands),
    });
  }

  return (
    <form className="panel stack" onSubmit={submit} aria-label="프로젝트 고치기">
      {repo && (
        <div className="field">
          <label htmlFor={`${id}-name`}>이름</label>
          <input
            id={`${id}-name`}
            className="input"
            value={name}
            required
            maxLength={NAME_MAX}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
      )}
      <div className="field">
        <label htmlFor={`${id}-description`}>설명</label>
        <input
          id={`${id}-description`}
          className="input"
          value={description}
          maxLength={DESCRIPTION_MAX}
          onChange={(e) => setDescription(e.target.value)}
        />
      </div>
      <div className="field">
        <label htmlFor={`${id}-stack`}>스택</label>
        <input
          id={`${id}-stack`}
          className="input"
          value={stack}
          placeholder="예: Next.js, NestJS, Postgres"
          onChange={(e) => setStack(e.target.value)}
        />
        <small className="note">쉼표로 나눠 {STACK_MAX}개까지</small>
      </div>
      <div className="field">
        <label htmlFor={`${id}-commands`}>명령</label>
        <textarea
          id={`${id}-commands`}
          className="input"
          rows={4}
          value={commands}
          placeholder={'test: pnpm test\nbuild: pnpm build'}
          onChange={(e) => setCommands(e.target.value)}
        />
        <small className="note">한 줄에 "이름: 명령", {COMMANDS_MAX}개까지</small>
      </div>
      {repo && (
        <div className="field">
          <label htmlFor={`${id}-deploy`}>배포</label>
          <select
            id={`${id}-deploy`}
            className="input"
            value={deploy}
            onChange={(e) => setDeploy(e.target.value)}
          >
            {/* Moida 앱 배포는 그만둬 새로 고르지 못한다: 이미 그 값인 프로젝트에만 보인다 (K3a) */}
            {['none', 'ci', ...(deploy === 'moida_app' ? ['moida_app'] : [])].map((d) => (
              <option key={d} value={d}>
                {PROJECT_DEPLOY_LABELS[d]}
              </option>
            ))}
          </select>
        </div>
      )}
      {repo && (
        <div className="field">
          <label className="row">
            <input type="checkbox" checked={selfFix} onChange={() => setSelfFix(!selfFix)} />
            Moida 고치기
          </label>
          <small className="note">
            모인 오류를 Moda가 이 저장소에 PR로 고쳐요. 하루 3개까지, 머지 · 배포는 직접. Moida
            저장소 프로젝트 하나에만
          </small>
        </div>
      )}
      <div className="field">
        <label htmlFor={`${id}-map`}>지도</label>
        <textarea
          id={`${id}-map`}
          className="input"
          rows={14}
          value={map}
          maxLength={MAP_MAX}
          placeholder="구조 · 규칙 · 주의할 곳. 예: 화면은 apps/web, API는 apps/server. 마이그레이션은 새 파일로만"
          onChange={(e) => setMap(e.target.value)}
        />
        <small className="note">
          이 프로젝트의 대화에서 도는 일마다 에이전트가 읽어요 · {map.length.toLocaleString()} /{' '}
          {MAP_MAX.toLocaleString()}자
        </small>
      </div>
      {problem && <p className="error">{problem}</p>}
      <div className="row">
        <SaveButton busy={busy} saved={saved} />
      </div>
    </form>
  );
}
