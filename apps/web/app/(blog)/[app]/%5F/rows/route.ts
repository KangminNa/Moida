import type { NextRequest } from 'next/server';
import { appRowsAnswer } from '../../../../_blog/app-rows';
import { slugFrom } from '../../../../_blog/format';

// 앱 코드의 방문자 줄 읽기 (moida.from(표)의 읽기, Moida 2 S5b): 누구나 읽는 표만, 공개하는 표는 공개한 줄만
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ app: string }> };

export async function GET(request: NextRequest, { params }: Params): Promise<Response> {
  return appRowsAnswer(request, slugFrom((await params).app));
}
