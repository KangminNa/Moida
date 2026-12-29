import { BaseRequest, type RequestFields } from '../../platform';
import { HubMessageInput } from '../link/hub-message.input';
import type { DirectEdit, DirectSession } from './hub-direct.view';

// 앱이 알린, 사람이 직접 연 Claude Code · Codex 세션의 지금 목록 (docs/허브.md 5p-4)과 고친 파일 (5p-6).
// 서버는 메모리에만 두고 표에 쓰지 않는다

/** 앱 안의 Moda가 하는 일 하나와 고친 파일. 어느 대화의 일인지는 앱의 말이 아니라 서버가 일 번호로 안다 */
export interface DirectWorkSaid {
  readonly taskId: string;
  readonly working: boolean;
  readonly edits: readonly DirectEdit[];
}

/** 앱의 direct.state { items, works? }. 늘 목록 전체다. 적힌 칸 말고는 받지 않는다 (전체 경로 · 말 · 명령이 섞여 오지 않게) */
export class HubDirectInput extends BaseRequest {
  static readonly MAX = 30;
  static readonly EDITS_MAX = 20;
  static readonly TOOLS: readonly string[] = ['claude_code', 'codex'];
  static readonly STATES: readonly DirectSession['state'][] = [
    'work',
    'wait',
    'done',
    'fail',
    'halt',
    'quiet',
  ];
  private static readonly KEYS = ['tool', 'session', 'folder', 'state', 'at', 'edits'];
  private static readonly REPO = /^(local:[0-9a-f]{12}|[^\s/@]+\/[^\s@]+)$/;
  private static readonly TREE = /^[0-9a-f]{12}$/;

  private constructor(
    readonly items: readonly DirectSession[],
    /** null이면 겹친 세션을 받을 줄 모르는 옛 앱 */
    readonly works: readonly DirectWorkSaid[] | null,
  ) {
    super();
  }

  static from(raw: unknown): HubDirectInput {
    return BaseRequest.read(raw, (f) => {
      HubMessageInput.only(f, raw, ['items', 'works']);
      const said = raw as { items?: unknown; works?: unknown } | null;
      const items = f.nestedList('items', HubDirectInput.MAX).map((i, n): DirectSession => {
        const row = HubDirectInput.row(said?.items, n);
        HubMessageInput.only(i, row, HubDirectInput.KEYS);
        const tool = i.text('tool', 20);
        if (!HubDirectInput.TOOLS.includes(tool))
          i.reject('tool', `${HubDirectInput.TOOLS.join(' · ')} 중 하나여야 해요`);
        const mood = i.text('state', 10);
        const state = HubDirectInput.STATES.find((s) => s === mood);
        if (!state) i.reject('state', `${HubDirectInput.STATES.join(' · ')} 중 하나여야 해요`);
        const folder = i.optionalText('folder', 80) ?? '';
        if (/[\\/]/.test(folder)) i.reject('folder', '폴더의 이름만 보내 주세요');
        const session = i.text('session', 200);
        const at = HubDirectInput.time(i);
        const edits = HubDirectInput.edits(i, row);
        return { tool, session, folder, state: state ?? 'quiet', at, edits };
      });
      if (said?.works === undefined) return new HubDirectInput(items, null);
      const works = f.nestedList('works', HubDirectInput.MAX).map((w, n): DirectWorkSaid => {
        const row = HubDirectInput.row(said.works, n);
        HubMessageInput.only(w, row, ['id', 'state', 'edits']);
        const state = w.text('state', 10);
        if (state !== 'work' && state !== 'done') w.reject('state', 'work · done 중 하나여야 해요');
        const edits = HubDirectInput.edits(w, row);
        return { taskId: w.uuid('id'), working: state === 'work', edits };
      });
      return new HubDirectInput(items, works);
    });
  }

  /** 저장소 안의 경로만. 전체 경로나 저장소 밖을 가리키는 경로면 거절한다 */
  private static edits(f: RequestFields, raw: unknown): DirectEdit[] {
    const rows = (raw as { edits?: unknown } | null)?.edits;
    return f.optionalNestedList('edits', HubDirectInput.EDITS_MAX).map((e, n) => {
      HubMessageInput.only(e, HubDirectInput.row(rows, n), ['repo', 'tree', 'path', 'at']);
      const repo = e.text('repo', 510);
      if (!HubDirectInput.REPO.test(repo)) e.reject('repo', '저장소의 모양이 아니에요');
      const tree = e.text('tree', 12);
      if (!HubDirectInput.TREE.test(tree)) e.reject('tree', '작업 폴더의 모양이 아니에요');
      const path = e.text('path', 500);
      if (/\\|^[a-z]:/i.test(path) || path.split('/').some((p) => ['', '.', '..'].includes(p)))
        e.reject('path', '저장소 안의 경로만 보내 주세요');
      // 그 컴퓨터의 시계가 빠르면 지금으로
      const at = new Date(Math.min(HubDirectInput.time(e).getTime(), Date.now()));
      return { repo, tree, path, at };
    });
  }

  private static time(f: RequestFields): Date {
    const at = new Date(f.text('at', 40));
    if (Number.isNaN(at.getTime())) f.reject('at', '때의 모양이 아니에요');
    return at;
  }

  private static row(rows: unknown, n: number): unknown {
    return Array.isArray(rows) ? rows[n] : null;
  }
}
