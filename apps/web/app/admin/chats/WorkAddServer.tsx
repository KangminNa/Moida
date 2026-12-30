'use client';

import { type FormEvent, useRef, useState } from 'react';
import type { Project } from '../../_task/types';
import { useNewProject, useRemoteRepos } from '../projects/use-new-project';
import { WorkAddRepos } from './WorkAddRepos';
import { remoteRow } from './work-add';

/** 칸의 길이 (서버 Project의 값과 같다) */
const NAME_MAX = 60;
const DESCRIPTION_MAX = 200;

type Made = {
  reload: () => Promise<void>;
  onDone: (project: Project) => void;
};

// 컴퓨터 없이 (관리자): 서버의 GitHub 토큰으로 보이는 저장소에서 고르고 프로젝트만 만든다. 코드는 서버의 샌드박스가 그때 받는다
export function WorkAddServer({ reload, onDone }: Made) {
  const remote = useRemoteRepos();
  const { save, create } = useNewProject(reload);
  const [picked, setPicked] = useState<string | null>(null);
  const requestId = useRef('');
  const repo = remote.data?.repos.find((r) => r.fullName === picked) ?? null;

  function pick(name: string) {
    requestId.current = crypto.randomUUID();
    save.clear();
    setPicked(name);
  }

  async function go() {
    if (!repo) return;
    const name = (repo.fullName.split('/').pop() ?? repo.fullName).slice(0, NAME_MAX);
    const made = await create({ requestId: requestId.current, name, description: '', repo });
    if (made) onDone(made);
    else await remote.reload();
  }

  return (
    <>
      <WorkAddRepos
        rows={remote.data?.repos.map(remoteRow) ?? []}
        loading={!remote.data}
        problem={save.problem ?? remote.error}
        more={false}
        computer={null}
        picked={picked}
        onPick={pick}
      />
      <footer className="work-add-foot">
        <span>컴퓨터에 받지 않고 서버에서 일해요</span>
        <button
          type="button"
          className="cta small"
          disabled={!repo || save.busy !== null}
          onClick={go}
        >
          {save.busy ? '만드는 중' : '프로젝트 만들기'}
        </button>
      </footer>
    </>
  );
}

// 저장소 없이 (관리자): 이름과 설명만
export function WorkAddPlain({ reload, onDone }: Made) {
  const { save, create } = useNewProject(reload);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const requestId = useRef<string | null>(null);
  const edit = (apply: () => void) => {
    requestId.current = null;
    apply();
  };

  async function submit(event: FormEvent) {
    event.preventDefault();
    requestId.current ??= crypto.randomUUID();
    const made = await create({
      requestId: requestId.current,
      name: name.trim(),
      description: description.trim(),
      repo: null,
    });
    if (made) onDone(made);
  }

  return (
    <form className="work-add-form" onSubmit={submit}>
      <div>
        <label htmlFor="work-add-name">이름</label>
        <input
          id="work-add-name"
          className="input"
          value={name}
          required
          maxLength={NAME_MAX}
          placeholder="예: 봄 행사 준비"
          onChange={(e) => edit(() => setName(e.target.value))}
        />
        <label htmlFor="work-add-about">설명</label>
        <input
          id="work-add-about"
          className="input"
          value={description}
          maxLength={DESCRIPTION_MAX}
          placeholder="없어도 돼요"
          onChange={(e) => edit(() => setDescription(e.target.value))}
        />
        {save.problem && <p className="error">{save.problem}</p>}
      </div>
      <footer className="work-add-foot">
        <span>디자인 · 조사처럼 코드가 없는 일을 묶어요</span>
        <button
          type="submit"
          className="cta small"
          disabled={name.trim() === '' || save.busy !== null}
        >
          {save.busy ? '만드는 중' : '프로젝트 만들기'}
        </button>
      </footer>
    </form>
  );
}
