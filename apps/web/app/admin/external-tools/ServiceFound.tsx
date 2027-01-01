'use client';

import Link from 'next/link';
import { type ReactNode, useState } from 'react';
import type { ConnectFound, ConnectWay } from '../../_task/types';
import { HOME_HREF } from '../menu';
import { ServiceRow } from './ServiceRow';

const LOGIN = {
  oauth: '로그인하면 바로 쓸 수 있어요',
  key: '키를 넣으면 쓸 수 있어요',
  open: '로그인 없이 쓸 수 있어요',
} as const;

const waysKey = (way: ConnectWay) => `${way.from}:${way.id}`;

/** 찾은 것: 회사가 만든 MCP가 맨 위, 그다음 API · 사이트, 다른 사람이 만든 것은 접어 둔다 */
export function ServiceFound({
  asked,
  found,
  busy,
  onAdd,
  site,
}: {
  asked: string;
  found: ConnectFound;
  busy: boolean;
  onAdd: (way: ConnectWay) => void;
  /** 사이트로 쓰기 한 줄 */
  site: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const { official, others } = found;
  const name = found.title ?? asked;

  const row = (way: ConnectWay) => (
    <ServiceRow
      key={waysKey(way)}
      title={way.title}
      lines={
        way.official
          ? [`회사(${way.publisher})가 직접 만든 공식 MCP예요`, way.login && LOGIN[way.login]]
          : [
              way.does,
              way === official
                ? `게시자 ${way.publisher} · 찾던 서비스가 맞는지 주소를 확인해 주세요`
                : `게시자 ${way.publisher} · ${way.host}`,
            ]
      }
    >
      <span className="pill">{way.official ? '공식 MCP' : 'MCP'}</span>
      {way.added ? (
        <span className="svc-on">더해 둠</span>
      ) : (
        <button
          type="button"
          className={way.official ? 'cta small' : 'ghost'}
          disabled={busy}
          onClick={() => onAdd(way)}
        >
          더하기
        </button>
      )}
    </ServiceRow>
  );

  return (
    <>
      {official && (
        <section aria-label={official.official ? '가장 좋은 방법' : '찾은 MCP'}>
          <div className="svc-h">
            <h3>{official.official ? '가장 좋은 방법' : '찾은 MCP'}</h3>
          </div>
          <ul className="list">{row(official)}</ul>
        </section>
      )}
      <section aria-label={official ? '다른 방법' : '방법'}>
        <div className="svc-h">
          <h3>{official ? '다른 방법' : '방법'}</h3>
          {!official && <span>회사가 직접 만든 MCP는 찾지 못했어요</span>}
        </div>
        <ul className="list">
          {site}
          <ServiceRow
            title="API로 붙이기"
            lines={['Moda가 공식 API 문서를 찾아 제안하고 승인하면 켜져요']}
          >
            <span className="pill">API</span>
            <Link
              className="ghost"
              href={`${HOME_HREF}?${new URLSearchParams({ ask: `${name}의 공식 API를 찾아 붙여줘` })}`}
            >
              Moda에게 맡기기
            </Link>
          </ServiceRow>
          {others.length > 0 && (
            <ServiceRow
              mark="?"
              title={`다른 사람이 만든 MCP ${others.length}개`}
              lines={['회사가 만든 것이 아니라서 접어 뒀어요']}
            >
              <button
                type="button"
                className="ghost"
                aria-expanded={open}
                onClick={() => setOpen(!open)}
              >
                {open ? '접기' : '보기'}
              </button>
            </ServiceRow>
          )}
          {open && others.map(row)}
        </ul>
      </section>
    </>
  );
}
