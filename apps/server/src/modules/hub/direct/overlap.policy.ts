import { createHash } from 'node:crypto';
import type { EditMark, Editor, Overlap } from './hub-direct.view';

// 같은 파일을 고치는 세션 찾기 (docs/허브.md 5p-6). 앱들이 알린 "저장소 + 저장소 안의 경로"만 견준다. 코드는 서버에 오지 않는다.
// 최근 30분만 세는 것은 앱이 한다 (EditBook): 때가 지나면 그 파일을 뺀 목록이 다시 온다

interface Hit {
  readonly folder: boolean;
  readonly path: string;
  readonly a: EditMark;
  readonly b: EditMark;
}

// biome-ignore lint/complexity/noStaticOnlyClass: 규칙 하나 (상태 없음)
export class OverlapPolicy {
  static readonly FILES_MAX = 20;
  private static readonly LOCAL = 'local:';

  /** 겹친 짝을 양쪽에서 본 것으로. 최근 것부터 */
  static find(editors: readonly Editor[]): Overlap[] {
    const byFile = new Map<string, { editor: Editor; mark: EditMark }[]>();
    const pairs = new Map<string, { a: Editor; b: Editor; hits: Hit[] }>();
    for (const editor of editors)
      for (const mark of editor.marks) {
        const file = OverlapPolicy.fileKey(editor, mark);
        const before = byFile.get(file) ?? [];
        byFile.set(file, before);
        for (const seen of before) {
          const hit = OverlapPolicy.hit(seen, { editor, mark });
          if (!hit) continue;
          const id = OverlapPolicy.pairId(seen.editor, editor);
          const pair = pairs.get(id) ?? { a: seen.editor, b: editor, hits: [] };
          pairs.set(id, pair);
          pair.hits.push(hit);
        }
        before.push({ editor, mark });
      }
    return [...pairs]
      .flatMap(([id, { a, b, hits }]) => [
        OverlapPolicy.side(id, a, b, hits, (h) => h.b),
        OverlapPolicy.side(id, b, a, hits, (h) => h.a),
      ])
      .sort((x, y) => y.at.getTime() - x.at.getTime());
  }

  private static hit(
    one: { editor: Editor; mark: EditMark },
    two: { editor: Editor; mark: EditMark },
  ): Hit | null {
    if (one.editor === two.editor) return null;
    if (one.editor.chatId !== null && one.editor.chatId === two.editor.chatId) return null;
    const [a, b] = [one.mark, two.mark];
    const folder = one.editor.hubId === two.editor.hubId && a.tree === b.tree;
    // 같은 폴더에서 앞 세션이 끝난 뒤 이어서 고치는 것은 겹친 것이 아니다
    return folder && !(a.working && b.working) ? null : { folder, path: a.path, a, b };
  }

  private static side(
    id: string,
    mine: Editor,
    other: Editor,
    hits: readonly Hit[],
    theirs: (hit: Hit) => EditMark,
  ): Overlap {
    const marks = hits.map(theirs).sort((x, y) => y.at.getTime() - x.at.getTime());
    return {
      ...{ id, mine, other },
      kind: hits.some((h) => h.folder) ? 'folder' : 'copy',
      files: [...new Set(marks.map((m) => m.path))].slice(0, OverlapPolicy.FILES_MAX),
      at: (marks[0] as EditMark).at,
      working: marks.some((m) => m.working),
    };
  }

  private static fileKey({ hubId }: Editor, { repo, path }: EditMark): string {
    return [repo.startsWith(OverlapPolicy.LOCAL) ? hubId : '', repo, path].join('\0');
  }

  private static pairId(a: Editor, b: Editor): string {
    const key = (e: Editor) => [e.hubId, e.tool, e.session ?? '', e.chatId ?? ''].join('\0');
    return createHash('sha256')
      .update([key(a), key(b)].sort().join('\0\0'))
      .digest('hex')
      .slice(0, 16);
  }
}
