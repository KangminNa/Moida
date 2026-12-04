import { serverFetch, serverRaw } from '../_lib/server-api';
import type { PublicApp } from './types';

// 앱 표의 그림 (S5 남은 일, 칸 종류 file): GET <앱 주소>/_/file/<표>/<줄 id>/<칸> (moida.fileUrl).
// 서버가 공개한 줄의 file 칸만 내보낸다 (누구나 읽는 표 · 회원 쪽 역할로 읽음). 웹은 쿠키 없이 묻고 형식 · 크기 · 격리 머리글을 그대로 넘긴다.
// 미리 보기 주소 아래(/<앱>/~<토큰>/_/file/…, [[...path]]가 받는다)는 그 토큰의 앱이고 담아 두지 않는다

const NAME = /^[a-z][a-z0-9_]{0,39}$/;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const PASSED = [
  'content-type',
  'content-length',
  'cache-control',
  'content-security-policy',
  'x-content-type-options',
];

function missing(status = 404): Response {
  return new Response(status === 503 ? '서버에 닿지 못했어요' : '없는 그림이에요', {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

/** app: 앱 주소 (slug), parts: [표, 줄 id, 칸], ticket: 미리 보기 토큰 */
export async function appFileAnswer(
  app: string,
  parts: readonly string[],
  ticket: string | null = null,
): Promise<Response> {
  const [table = '', id = '', column = ''] = parts;
  if (parts.length !== 3 || !NAME.test(table) || !ID.test(id) || !NAME.test(column))
    return missing();
  const rest = `${table}/${id}/${column}`;
  let path = `/api/community/file/preview/${encodeURIComponent(ticket ?? '')}/${rest}`;
  if (ticket === null) {
    const found = await serverFetch<PublicApp>(
      `/api/apps/by-slug/${encodeURIComponent(app)}`,
      true,
    );
    if (found.status === 0) return missing(503);
    if (found.status !== 200 || !found.data) return missing();
    path = `/api/community/file/${found.data.id}/${rest}`;
  }
  const res = await serverRaw(path);
  if (!res) return missing(503);
  if (!res.ok || !(res.headers.get('content-type') ?? '').startsWith('image/')) return missing();
  // 격리된 앱 화면(출처 없는 문서)이 <img>뿐 아니라 fetch로도 읽을 수 있게
  const headers = new Headers({ 'Access-Control-Allow-Origin': '*' });
  for (const key of PASSED) {
    const value = res.headers.get(key);
    if (value) headers.set(key, value);
  }
  return new Response(res.body, { status: 200, headers });
}
