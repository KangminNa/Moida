'use client';

import { type FormEvent, useId, useRef, useState } from 'react';

/** 칸의 길이 (서버 Project의 값과 같다) */
const NAME_MAX = 60;
const SLUG_MAX = 30;
const DESCRIPTION_MAX = 200;

/** 만들 때 보내는 본문 (POST /api/projects) */
export type CreateProjectBody = {
  requestId: string;
  name: string;
  slug: string;
  description: string;
  repoId: string | null;
};

// 저장소 프로젝트 만들기 (docs/운영.md 13.2): 이름 · 주소 · 설명, 코드 플러그인에 등록한 저장소가 있으면 하나를 고른다.
// 지도 · 스택 · 명령 · 배포는 만든 뒤 프로젝트 화면에서 적는다. 보낼 본문만 만들고 저장은 패널이 한다
export function RepoProjectForm({
  repos,
  busy,
  problem,
  onSubmit,
  onClose,
}: {
  /** 고를 저장소 (코드 플러그인이 꺼져 있거나 등록한 저장소가 없으면 빈 목록) */
  repos: readonly { id: string; name: string }[];
  busy: boolean;
  problem: string | null;
  /** 만들기. 됐으면 true */
  onSubmit: (body: CreateProjectBody) => Promise<boolean>;
  onClose: () => void;
}) {
  const id = useId();
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [description, setDescription] = useState('');
  const [repoId, setRepoId] = useState('');
  const requestId = useRef<string | null>(null);

  function edit(apply: () => void) {
    requestId.current = null;
    apply();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    requestId.current ??= crypto.randomUUID();
    const made = await onSubmit({
      requestId: requestId.current,
      name: name.trim(),
      slug: slug.trim(),
      description: description.trim(),
      repoId: repoId || null,
    });
    if (made) requestId.current = null;
  }

  return (
    <form className="panel stack" onSubmit={submit} aria-label="저장소 프로젝트 만들기">
      <b>저장소 프로젝트</b>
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
        <label htmlFor={`${id}-slug`}>주소</label>
        <input
          id={`${id}-slug`}
          className="input"
          value={slug}
          required
          minLength={2}
          maxLength={SLUG_MAX}
          pattern="[a-z0-9]+(-[a-z0-9]+)*"
          placeholder="예: shop-web"
          onChange={(e) => edit(() => setSlug(e.target.value))}
        />
        <small className="note">영어 소문자 · 숫자 · 하이픈, 2~{SLUG_MAX}자</small>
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
      {repos.length > 0 && (
        <div className="field">
          <label htmlFor={`${id}-repo`}>저장소</label>
          <select
            id={`${id}-repo`}
            className="input"
            value={repoId}
            onChange={(e) => edit(() => setRepoId(e.target.value))}
          >
            <option value="">고르지 않음</option>
            {repos.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </div>
      )}
      {problem && <p className="error">{problem}</p>}
      <div className="row">
        <button type="submit" className="cta" disabled={busy || !name.trim() || !slug.trim()}>
          {busy ? '만드는 중' : '만들기'}
        </button>
        <button type="button" className="ghost" disabled={busy} onClick={onClose}>
          닫기
        </button>
      </div>
    </form>
  );
}
