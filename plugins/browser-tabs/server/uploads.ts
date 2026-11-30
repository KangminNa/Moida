import { type RequestFields, type Work } from '../../../apps/server/src/plugin-api';
import { clicks } from './schema';
import type { ClickRow } from './tables';

// 승인 뒤 파일 올리기 (2026-11-30, 원칙 7: 파일을 바깥 사이트에 올리는 것도 승인 뒤). 클릭과 같은 줄(clicks)에 files를 두고
// 같은 길을 쓴다: 러너가 칸을 붙잡아(browser_click_hold + files) 승인을 올리고, 승인되면 붙잡은 러너가 그 칸에 그 파일만 넣는다
// (browser_click_next → browser_click_save). 누른 클릭과 달리 넣은 뒤에는 같은 작업이 이어서 돈다 (clicks.ts의 SaveClick).
// 어떤 결과물을 올려도 되는지(같은 대화의 것)는 러너가 그 일의 임대로 받을 때 코어가 본다 (begin_download, TaskQuery.heldMaterial):
// 여기서는 러너(믿는 쪽)가 받은 이름 · 크기 · 형식을 모양만 본다

/** 한 번에 올리는 파일 수와 하나의 크기 (러너의 BrowserStop과 같다) */
export const UPLOAD_MAX = 10;
export const UPLOAD_BYTES = 20 * 1024 * 1024;

/** 올릴 수 있는 형식: 그림 · PDF · 글자 */
const MIMES = /^(image\/(png|jpeg|gif|webp)|application\/pdf|text\/(plain|markdown|csv))$/;

/** 올릴 파일 하나 (clicks.files의 줄) */
export type UploadFile = { output_id: string; name: string; size: number; mime: string };

/** browser_click_hold의 files: 없으면 null(클릭), 있으면 1~10개 */
export function uploadFilesOf(f: RequestFields, raw: unknown): UploadFile[] | null {
  if ((raw as { files?: unknown } | null)?.files == null) return null;
  const list = f.nestedList('files', UPLOAD_MAX).map((item) => {
    const mime = item.text('mime', 100).toLowerCase();
    if (mime && !MIMES.test(mime)) item.reject('mime', '그림 · PDF · 글자 파일만 올려요');
    return {
      output_id: item.uuid('output_id'),
      name: item.text('name', 200),
      size: item.integer('size', 1, UPLOAD_BYTES),
      mime,
    };
  });
  if (list.length === 0) f.reject('files', '올릴 파일이 없어요');
  return list;
}

/** 줄의 files 칸을 읽는다 (없으면 null) */
export function filesOf(row: Readonly<ClickRow>): UploadFile[] | null {
  return Array.isArray(row.files) ? (row.files as UploadFile[]) : null;
}

/** 이 작업에서 마지막으로 승인 뒤 넣은 파일 (이어서 도는 실행이 그 탭에서 이어 간다). 없으면 null */
export async function lastUpload(work: Work, taskId: string): Promise<ClickRow | null> {
  const done = await work.rows(clicks, { task_id: taskId, status: 'clicked' }, { order: ['id'] });
  const uploads = done.filter((r) => filesOf(r) !== null);
  return uploads.at(-1) ?? null;
}
