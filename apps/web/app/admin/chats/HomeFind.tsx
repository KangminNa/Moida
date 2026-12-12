'use client';

import Link from 'next/link';
import { api } from '../../_lib/client-api';
import { useLiveValue } from '../../_lib/use-live';
import type { FindItem, FindResult } from '../../_platform/types';
import { chatDraftHref } from '../../_task/chat-draft';
import { Icon } from '../../_ui/Icon';
import { BROWSER_HREF } from '../menu';

/** 찾은 것의 종류 → 화면 이름 (서버의 모듈마다 등록한 종류, 등록한 차례로 온다) */
const KIND_LABELS: Readonly<Record<string, string>> = {
  file: '파일',
  chat: '대화',
  output: '결과물',
  scrap: '스크랩',
  room_item: '작업 결과물',
};

/** 주소처럼 보이면 열 주소 (빈칸이 없고 점이 있는 이름, 앞의 https는 없어도 된다). 아니면 null */
export function addressOf(text: string): string | null {
  const t = text.trim();
  if (!/^(https?:\/\/)?[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?(\/\S*)?$/i.test(t)) return null;
  return /^https?:\/\//i.test(t) ? t : `https://${t}`;
}

// 첫 화면의 찾기 칸 (2026-12-12, 사용자 "첫 화면은 브라우저 검색창"): 입력한 글로 내 것(파일 · 대화 · 결과물 · 스크랩 · 작업 결과물)을
// 바로 찾아 종류마다 보인다 (GET api/find, AI 없음). 주소처럼 보이면 서버 브라우저로 열기, 찾은 것은 Moda에게 정리 맡기기.
// Enter는 웹에서 찾기(/admin/find)라 맡길 일은 맨 위의 "Moda에게 맡기기"로 대화를 연다 (2026-12-12 찾기 W3)
export function HomeFind({ q }: { q: string }) {
  const found = useLiveValue<FindResult>(
    `find:${q}`,
    () => api<FindResult>('GET', `/api/find?q=${encodeURIComponent(q)}`),
    null,
  );
  const address = addressOf(q);
  const items = found.data?.q === q ? found.data.items : null;
  const groups = new Map<string, FindItem[]>();
  for (const item of items ?? []) groups.set(item.kind, [...(groups.get(item.kind) ?? []), item]);

  return (
    <section className="home-find" aria-label="찾은 것">
      <Link className="home-find-go" href={chatDraftHref(q)}>
        <Icon name="chat" />
        <span>
          Moda에게 맡기기 <small>{q}</small>
        </span>
      </Link>
      {address && (
        <Link className="home-find-go" href={`${BROWSER_HREF}?url=${encodeURIComponent(address)}`}>
          <Icon name="site" />
          <span>
            서버 브라우저로 열기 <small>{address}</small>
          </span>
        </Link>
      )}
      {found.error && <p className="error">{found.error}</p>}
      {items === null && !found.error && <p className="label-mono loading">찾는 중…</p>}
      {items?.length === 0 && !address && <p className="rows-empty">“{q}” 찾은 것 없음</p>}
      {[...groups].map(([kind, hits]) => (
        <div key={kind} className="home-find-group">
          <h3>{KIND_LABELS[kind] ?? kind}</h3>
          <ul>
            {hits.map((hit) => (
              <li key={`${hit.kind}:${hit.id}`}>
                <Link href={hit.href}>
                  <b className="clamp-1">{hit.title}</b>
                  {hit.place && <small>{hit.place}</small>}
                  {hit.snippet && hit.snippet !== hit.title && (
                    <span className="clamp-1">{hit.snippet}</span>
                  )}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
      {(items?.length ?? 0) > 0 && (
        <Link
          className="ghost home-find-tidy"
          href={chatDraftHref(`"${q}" 관련해서 찾은 것들을 한 파일로 정리해 줘`)}
        >
          Moda에게 정리 맡기기
        </Link>
      )}
    </section>
  );
}
