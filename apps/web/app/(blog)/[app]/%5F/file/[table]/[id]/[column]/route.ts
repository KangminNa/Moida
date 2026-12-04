import { appFileAnswer } from '../../../../../../../_blog/app-files';
import { slugFrom } from '../../../../../../../_blog/format';

// 앱 표의 그림 (moida.fileUrl, S5 남은 일): 공개한 줄의 file 칸 하나. 미리 보기 주소 아래는 [[...path]]가 받는다
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ app: string; table: string; id: string; column: string }> };

export async function GET(_request: Request, { params }: Params): Promise<Response> {
  const { app, table, id, column } = await params;
  return appFileAnswer(slugFrom(app), [table, id, column]);
}
