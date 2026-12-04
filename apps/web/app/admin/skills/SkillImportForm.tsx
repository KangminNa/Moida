'use client';

import { useState } from 'react';

export type SkillImportBody = { url: string; name?: string; useWhen?: string; roles?: string[] };

// 바깥 스킬 가져오기 (docs/운영.md 13.5 P7): 공개 https 주소의 SKILL.md 하나를 제안으로 받는다.
// 서버가 주소를 대신 읽고(128KB) 위험 문구를 검사한다. 바깥 출처라 늘 관리자가 받아들여야 반영된다
export function SkillImportForm({
  busy,
  onSubmit,
}: {
  busy: boolean;
  onSubmit: (body: SkillImportBody) => void;
}) {
  const [url, setUrl] = useState('');
  const [name, setName] = useState('');
  const [useWhen, setUseWhen] = useState('');
  const [roles, setRoles] = useState('');

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const roleList = roles
      .split(',')
      .map((r) => r.trim())
      .filter((r) => r !== '');
    onSubmit({
      url: url.trim(),
      ...(name.trim() ? { name: name.trim() } : {}),
      ...(useWhen.trim() ? { useWhen: useWhen.trim() } : {}),
      ...(roleList.length > 0 ? { roles: roleList } : {}),
    });
  }

  return (
    <form className="stack" onSubmit={submit} aria-label="바깥 스킬 가져오기">
      <h2 className="label-mono">바깥 스킬 가져오기</h2>
      <input
        className="input"
        type="url"
        aria-label="SKILL.md 주소"
        placeholder="https://github.com/…/SKILL.md"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
      />
      <div className="row">
        <input
          className="input"
          aria-label="이름"
          placeholder="이름 (비우면 파일의 name)"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <input
          className="input"
          aria-label="역할"
          placeholder="역할 (쉼표로, 예: writer)"
          value={roles}
          onChange={(e) => setRoles(e.target.value)}
        />
      </div>
      <input
        className="input"
        aria-label="쓰는 때"
        placeholder="쓰는 때 (비우면 파일의 description)"
        value={useWhen}
        onChange={(e) => setUseWhen(e.target.value)}
      />
      <div className="row">
        <button type="submit" className="cta small" disabled={busy || !url.startsWith('https://')}>
          가져오기
        </button>
      </div>
    </form>
  );
}
