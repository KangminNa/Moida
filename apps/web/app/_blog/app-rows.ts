import type { NextRequest } from 'next/server';
import type { AppRowPage } from '../_community/types';
import { serverFetch } from '../_lib/server-api';
import type { PublicApp } from './types';

// 앱 코드의 방문자 줄 읽기 (Moida 2 S5b, 블로그 → 앱): GET <앱 주소>/_/rows?table=<표>&<칸>=<연산>.<값>&order=&limit=&offset=.
// 격리된 앱 화면(기본 도메인의 /<앱>, 출처 없는 문서)은 회원 API를 쓰지 못한다: 누구나 읽는 표만 로그인 없이 서버에 묻고
// 공개하는 표는 공개한 줄만 받는다 (moida.from(표)의 읽기가 이 길로 온다). 쿠키는 넘기지 않고 모든 출처에 연다.
// 미리 보기 주소 아래(/<앱>/~<토큰>/_/rows, [[...path]]가 받는다)는 그 토큰의 앱을 공개된 것처럼 읽는다 (S5 남은 일):
// 방문자와 같은 줄(공개하는 표는 공개한 줄만)이고 어디에도 담아 두지 않는다

const HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'X-Content-Type-Options': 'nosniff',
  'Access-Control-Allow-Origin': '*',
};

function json(status: number, body: unknown, ticket: string | null = null): Response {
  const cache = status === 200 && ticket === null ? 'public, max-age=30' : 'no-store';
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...HEADERS, 'Cache-Control': cache },
  });
}

/** app: 앱 주소 (slug), ticket: 미리 보기 토큰 */
export async function appRowsAnswer(
  request: NextRequest,
  app: string,
  ticket: string | null = null,
): Promise<Response> {
  const asked = new URLSearchParams(request.nextUrl.searchParams);
  const table = asked.get('table') ?? '';
  asked.delete('table');
  if (!/^[a-z][a-z0-9_]{0,39}$/.test(table)) return json(400, { message: '읽을 수 없는 표예요' });
  if (ticket !== null) return previewRows(ticket, table, asked);
  const found = await serverFetch<PublicApp>(`/api/apps/by-slug/${encodeURIComponent(app)}`, true);
  if (found.status === 0) return json(503, { message: '서버에 닿지 못했어요' });
  if (found.status !== 200 || !found.data) return json(404, { message: '없는 앱이에요' });
  const reply = await serverFetch<AppRowPage>(
    `/api/community/rows/${found.data.id}/${table}?${asked}`,
    true,
  );
  if (reply.status === 0) return json(503, { message: '서버에 닿지 못했어요' });
  if (reply.status !== 200)
    return json(reply.status === 400 ? 400 : 404, { message: '없는 표예요' });
  return json(200, reply.data);
}

/** 미리 보기 토큰의 앱 (비공개 앱도). 토큰이 앱을 정한다: 주소의 앱 이름은 보지 않는다 (서버의 미리 보기 화면과 같다) */
async function previewRows(
  ticket: string,
  table: string,
  asked: URLSearchParams,
): Promise<Response> {
  const reply = await serverFetch<AppRowPage>(
    `/api/community/rows/preview/${encodeURIComponent(ticket)}/${table}?${asked}`,
    true,
  );
  if (reply.status === 0) return json(503, { message: '서버에 닿지 못했어요' }, ticket);
  if (reply.status !== 200)
    return json(reply.status === 400 ? 400 : 404, { message: '없는 표예요' }, ticket);
  return json(200, reply.data, ticket);
}
