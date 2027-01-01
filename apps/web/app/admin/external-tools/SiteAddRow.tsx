'use client';

import { type FormEvent, useId, useState } from 'react';
import type { Hub } from '../../_hub/types';
import { Icon } from '../../_ui/Icon';
import { ServiceRow } from './ServiceRow';

export type SiteBody = { hubId: string; name: string; url: string };

/** 사이트로 쓰기: 내 컴퓨터 하나의 목록에 주소를 더한다. 로그인은 그 컴퓨터의 Chrome에 있다 */
export function SiteAddRow({
  hubs,
  name: known,
  url: found,
  main,
  busy,
  onSubmit,
}: {
  /** 내 컴퓨터들 */
  hubs: readonly Hub[];
  name: string;
  url: string;
  /** 더 나은 방법이 없어 이것이 주 동작인가 */
  main: boolean;
  busy: boolean;
  onSubmit: (body: SiteBody) => void;
}) {
  const form = useId();
  const [name, setName] = useState(known);
  const [url, setUrl] = useState(found);
  const [picked, setPicked] = useState<string | null>(null);
  const hubId = picked ?? (hubs.find((h) => h.online) ?? hubs[0])?.id ?? null;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (hubId) onSubmit({ hubId, name: name.trim(), url: url.trim() });
  }

  const fields = hubId && (
    <form id={form} className="svc-fields" onSubmit={submit}>
      <input
        className="input"
        aria-label="사이트 이름"
        placeholder="이름"
        value={name}
        maxLength={40}
        onChange={(e) => setName(e.target.value)}
      />
      <input
        className="input"
        aria-label="사이트 주소"
        placeholder="회사에서 쓰는 주소"
        value={url}
        required
        maxLength={2000}
        onChange={(e) => setUrl(e.target.value)}
      />
      {hubs.length > 1 && (
        <select
          className="input"
          aria-label="로그인된 컴퓨터"
          value={hubId}
          onChange={(e) => setPicked(e.target.value)}
        >
          {hubs.map((h) => (
            <option key={h.id} value={h.id}>
              {h.online ? h.name : `${h.name} · 꺼짐`}
            </option>
          ))}
        </select>
      )}
    </form>
  );

  return (
    <ServiceRow
      mark={<Icon name="desktop" />}
      title="사이트로 쓰기"
      lines={[
        hubId
          ? '내 컴퓨터의 Chrome에 로그인된 화면에서 일해요'
          : '컴퓨터에 Moida 앱을 설치하고 로그인하면 쓸 수 있어요',
      ]}
      under={fields}
    >
      <span className="pill">사이트</span>
      {hubId && (
        <button type="submit" form={form} className={main ? 'cta small' : 'ghost'} disabled={busy}>
          더하기
        </button>
      )}
    </ServiceRow>
  );
}
