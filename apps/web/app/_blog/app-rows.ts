import type { NextRequest } from 'next/server';
import type { AppRowPage } from '../_community/types';
import { serverFetch } from '../_lib/server-api';
import type { PublicApp } from './types';

// 앱 코드의 방문자 줄 읽기 (Moida 2 S5b, 블로그 → 앱): GET <앱 주소>/_/rows?table=<표>&<칸>=<연산>.<값>&order=&limit=&offset=.
// 격리된 앱 화면(기본 도메인의 /<앱>, 출처 없는 문서)은 회원 API를 쓰지 못한다: 누구나 읽는 표만 로그인 없이 서버에 묻고
// 공개하는 표는 공개한 줄만 받는다 (moida.from(표)의 읽기가 이 길로 온다). 쿠키는 넘기지 않고 모든 출처에 연다.
// 미리 보기 주소 아래에는 없다: 공개 앱의 데이터만

const HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'X-Content-Type-Options': 'nosniff',
  'Access-Control-Allow-Origin': '*',
};

function json(status: number, body: unknown): Response {
  const cache = status === 200 ? 'public, max-age=30' : 'no-store';
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...HEADERS, 'Cache-Control': cache },
  });
}

/** app: 앱 주소 (slug) */
export async function appRowsAnswer(request: NextRequest, app: string): Promise<Response> {
  const asked = new URLSearchParams(request.nextUrl.searchParams);
  const table = asked.get('table') ?? '';
  asked.delete('table');
  if (!/^[a-z][a-z0-9_]{0,39}$/.test(table)) return json(400, { message: '읽을 수 없는 표예요' });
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
