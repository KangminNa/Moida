'use client';

import { type FormEvent, useId, useRef, useState } from 'react';
import type { RemoteRepo } from '../../_task/types';

/** 칸의 길이 (서버 Project의 값과 같다) */
const NAME_MAX = 60;
const DESCRIPTION_MAX = 200;

/** 만들 때 패널에 넘기는 것. 주소(slug)는 서버가 이름에서 정한다 (K3a) */
export type NewProject = {
  requestId: string;
  /** repo 저장소 프로젝트 · plain 저장소 없이 디자인 · 브라우저 작업 (C) */
  kind: 'repo' | 'plain';
  name: string;
  description: string;
  /** 고른 GitHub 저장소 (repo만). 아직 등록하지 않았으면 패널이 먼저 등록한다 */
  repo: RemoteRepo | null;
};

/** 저장소 이름 (owner/name의 name) */
const shortName = (repo: RemoteRepo) => repo.fullName.split('/').pop() ?? repo.fullName;

// 프로젝트 만들기 (docs/운영.md 13.2 · 작업장.md 17장 · K3a): 종류(저장소 · 일반) · 이름 · 설명.
// 저장소 프로젝트는 GitHub 토큰으로 보이는 저장소를 골라야 만든다 (이름은 저장소 이름으로 채운다).
// 지도 · 스택 · 명령 · 배포는 만든 뒤 프로젝트 화면에서 적는다. 보낼 것만 만들고 저장은 패널이 한다
export function RepoProjectForm({
  repos,
  reposProblem,
  busy,
  problem,
  onSubmit,
  onClose,
}: {
  /** 고를 GitHub 저장소 (불러오는 중이면 null) */
  repos: readonly RemoteRepo[] | null;
  /** 저장소 목록을 읽지 못한 까닭 (토큰 없음 · 코드 플러그인 꺼짐) */
  reposProblem: string | null;
  busy: boolean;
  problem: string | null;
  /** 만들기. 됐으면 true */
  onSubmit: (project: NewProject) => Promise<boolean>;
  onClose: () => void;
}) {
  const id = useId();
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [picked, setPicked] = useState('');
  const [kind, setKind] = useState<'repo' | 'plain'>('repo');
  const requestId = useRef<string | null>(null);
  const repo = repos?.find((r) => r.url === picked) ?? null;
  const ready = name.trim() !== '' && (kind === 'plain' || repo !== null);

  function edit(apply: () => void) {
    requestId.current = null;
    apply();
  }

  function pick(url: string) {
    edit(() => {
      const next = repos?.find((r) => r.url === url) ?? null;
      // 이름이 비었거나 앞에 고른 저장소 이름 그대로면 새 저장소 이름으로
      const before = repos?.find((r) => r.url === picked);
      if (next && (name.trim() === '' || (before && name === shortName(before))))
        setName(shortName(next));
      setPicked(url);
    });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    requestId.current ??= crypto.randomUUID();
    const made = await onSubmit({
      requestId: requestId.current,
      kind,
      name: name.trim(),
      description: description.trim(),
      repo: kind === 'repo' ? repo : null,
    });
    if (made) requestId.current = null;
  }

  return (
    <form className="panel stack" onSubmit={submit} aria-label="프로젝트 만들기">
      <b>새 프로젝트</b>
      <fieldset className="chips" aria-label="종류">
        <button
          type="button"
          className="chip"
          aria-pressed={kind === 'repo'}
          onClick={() => edit(() => setKind('repo'))}
        >
          저장소 (코드 작업)
        </button>
        <button
          type="button"
          className="chip"
          aria-pressed={kind === 'plain'}
          onClick={() => edit(() => setKind('plain'))}
        >
          일반 (디자인 · 브라우저 작업)
        </button>
      </fieldset>
      {kind === 'repo' && (
        <div className="field">
          <label htmlFor={`${id}-repo`}>GitHub 저장소</label>
          {reposProblem ? (
            <p className="error">{reposProblem}</p>
          ) : repos === null ? (
            <p className="label-mono loading">불러오는 중…</p>
          ) : (
            <select
              id={`${id}-repo`}
              className="input"
              value={picked}
              required
              onChange={(e) => pick(e.target.value)}
            >
              <option value="">저장소 고르기</option>
              {repos.map((r) => (
                <option key={r.url} value={r.url}>
                  {r.fullName}
                  {r.private ? ' · 비공개' : ''}
                  {r.repoId ? ' · 등록됨' : ''}
                </option>
              ))}
            </select>
          )}
          <small className="note">
            설정 › 연결 › MCP의 GitHub 토큰으로 보이는 저장소, 최근에 올린 순서로 300개까지
          </small>
        </div>
      )}
      <div className="field">
        <label htmlFor={`${id}-name`}>이름</label>
        <input
          id={`${id}-name`}
          className="input"
          value={name}
          required
          maxLength={NAME_MAX}
          placeholder="예: 쇼핑몰 웹"
          onChange={(e) => edit(() => setName(e.target.value))}
        />
      </div>
      <div className="field">
        <label htmlFor={`${id}-description`}>설명</label>
        <input
          id={`${id}-description`}
          className="input"
          value={description}
          maxLength={DESCRIPTION_MAX}
          placeholder="예: 주문을 받는 Next.js 웹"
          onChange={(e) => edit(() => setDescription(e.target.value))}
        />
      </div>
      {problem && <p className="error">{problem}</p>}
      <div className="row">
        <button type="submit" className="cta" disabled={busy || !ready}>
          {busy ? '만드는 중' : '만들기'}
        </button>
        <button type="button" className="ghost" disabled={busy} onClick={onClose}>
          닫기
        </button>
      </div>
    </form>
  );
}
