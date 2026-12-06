import { HandoffFileView, type HandoffLineRow } from './handoff.view';

// 넘겨받은 버전의 파일 목록 (K3b-1, docs/작업장.md 18.5): 어떤 칸이 어떤 파일이 되는지 한 곳에서 정한다.
// main: 파일 · 시안 · 그림(Penpot은 썸네일), source: Penpot의 .penpot 묶음, page-N: 카드뉴스의 장, body: 글(README.md)
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. 일의 목록과 받기 표가 함께 쓴다
export class HandoffFiles {
  private static readonly PAGE = /^page-(\d{1,2})$/;
  private static readonly EXT: Readonly<Record<string, string>> = {
    'text/html': 'html',
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/gif': 'gif',
    'image/webp': 'webp',
    'application/pdf': 'pdf',
    'text/markdown': 'md',
    'text/plain': 'txt',
  };

  /** 그 버전에서 받을 수 있는 파일들. 링크는 없다 */
  static list(row: Readonly<HandoffLineRow>): HandoffFileView[] {
    const files: HandoffFileView[] = [];
    const title = row.item_title;
    if (row.item_kind === 'link') return files;
    if (row.item_kind === 'card') {
      for (let page = 1; page <= Number(row.pages ?? 0); page++)
        files.push(new HandoffFileView(`page-${page}`, `${page}.png`, 'image/png', null));
      return files;
    }
    if (row.blob_hash) {
      const mime = row.mime ?? 'application/octet-stream';
      files.push(
        new HandoffFileView('main', HandoffFiles.named(title, mime), mime, Number(row.bytes)),
      );
    }
    if (row.source_blob_hash)
      files.push(
        new HandoffFileView(
          'source',
          `${title}.penpot`,
          'application/octet-stream',
          Number(row.source_bytes),
        ),
      );
    if (row.body_bytes !== null && Number(row.body_bytes) > 0)
      files.push(new HandoffFileView('body', 'README.md', 'text/markdown', Number(row.body_bytes)));
    return files;
  }

  /** 카드뉴스 장 번호 (page-N), 아니면 null */
  static pageOf(part: string): number | null {
    const found = HandoffFiles.PAGE.exec(part);
    return found ? Number(found[1]) : null;
  }

  /** 이름에 형식의 확장자가 없으면 붙인다 */
  private static named(title: string, mime: string): string {
    const ext = HandoffFiles.EXT[mime];
    if (!ext || title.toLowerCase().endsWith(`.${ext}`)) return title;
    return `${title}.${ext}`;
  }
}
