'use client';

import { api } from '../../../_lib/client-api';
import { renderMarkdown } from '../../../_lib/markdown';
import { useLiveValue } from '../../../_lib/use-live';
import type { IssueDetail } from '../../../_search/types';

// 회차 하나의 미리 보기: 메일 제목과 본문 (보낼 때 끝에 해지 링크가 붙는다)
export function IssuePreview({ id }: { id: string }) {
  const detail = useLiveValue(
    `search:letter:${id}`,
    () => api<IssueDetail>('GET', `/api/search/letters/${id}`),
    [],
  );
  if (detail.error) return <p className="error">{detail.error}</p>;
  if (!detail.data) return <p className="label-mono loading">불러오는 중…</p>;
  return (
    <div>
      <b>{detail.data.subject || '(제목 없음)'}</b>
      <div
        className="prose"
        // md → HTML은 본문의 HTML을 그리지 않고 결과를 한 번 더 거른다 (_lib/markdown.ts)
        // biome-ignore lint/security/noDangerouslySetInnerHtml: 위에서 거른 HTML
        dangerouslySetInnerHTML={{ __html: renderMarkdown(detail.data.markdown) }}
      />
    </div>
  );
}
