import type { HubRow } from '../hub.tables';

// 사람이 직접 연 세션 (docs/허브.md 5p-4)과 같은 파일을 고치는 세션 (5p-6). 표 행이 아니라 앱이 마지막으로 알린 direct.state다

/** 고친 파일 하나 */
export interface DirectEdit {
  /** 원격의 호스트/이름, 원격이 없으면 그 컴퓨터에서만 통하는 local:… */
  readonly repo: string;
  /** 작업 폴더를 되돌릴 수 없게 바꾼 표시 */
  readonly tree: string;
  readonly path: string;
  readonly at: Date;
}

/** 지금도 일하는 중인 세션이 고친 것인가 */
export interface EditMark extends DirectEdit {
  readonly working: boolean;
}

/** 고친 쪽 하나: 직접 연 세션이나 Moda의 대화 */
export interface Editor {
  readonly hubId: string;
  readonly hub: string;
  readonly ownerId: string | null;
  readonly tool: string;
  readonly session: string | null;
  /** Moda의 작업이면 그 대화. 나눈 일 · 비교하려고 맡긴 후보도 같은 대화라 서로 견주지 않는다 */
  readonly chatId: string | null;
  readonly marks: readonly EditMark[];
}

/** 한쪽에서 본 겹침 */
export interface Overlap {
  /** 짝마다 하나. 양쪽에서 같다 */
  readonly id: string;
  readonly mine: Editor;
  readonly other: Editor;
  /** folder: 같은 폴더에서 함께 고치는 중 · copy: 다른 사본이나 다른 컴퓨터 */
  readonly kind: 'folder' | 'copy';
  readonly files: readonly string[];
  /** 상대가 마지막으로 고친 때 */
  readonly at: Date;
  /** 상대가 지금도 일하는 중인가 */
  readonly working: boolean;
}

export interface DirectSession {
  readonly tool: string;
  /** 그 도구가 붙인 세션 번호 */
  readonly session: string;
  /** 폴더의 이름만 */
  readonly folder: string;
  readonly state: 'work' | 'wait' | 'done' | 'fail' | 'halt' | 'quiet';
  /** 이 상태가 된 때 (그 컴퓨터의 시계) */
  readonly at: Date;
  readonly edits: readonly DirectEdit[];
}

/** 앱 안의 Moda가 하는 일. 대화를 찾은 것만 */
export interface DirectWork {
  readonly taskId: string;
  readonly chatId: string;
  readonly working: boolean;
  readonly edits: readonly DirectEdit[];
}

/** 앱 하나가 마지막으로 알린 것. works가 null이면 겹친 세션을 받을 줄 모르는 옛 앱 */
export interface DirectNote {
  readonly items: readonly DirectSession[];
  readonly works: readonly DirectWork[] | null;
}

export type DirectHubRow = Pick<HubRow, 'id' | 'name' | 'owner_id'>;

/** api/direct-sessions: 연결된 컴퓨터마다 직접 연 세션들과, 같은 파일을 고치는 다른 세션이 있는 Moda의 대화들 */
export class HubDirectView {
  constructor(
    private readonly hubs: readonly DirectHubRow[],
    private readonly noteOf: (hubId: string) => DirectNote | null,
    private readonly overlaps: readonly Overlap[],
  ) {}

  toJSON() {
    const chats = new Set(this.overlaps.flatMap((o) => o.mine.chatId ?? []));
    return {
      sessions: this.hubs.flatMap((hub) =>
        (this.noteOf(hub.id)?.items ?? []).map((s) => ({
          hubId: hub.id,
          hub: hub.name,
          ownerId: hub.owner_id,
          tool: s.tool,
          session: s.session,
          folder: s.folder,
          state: s.state,
          at: s.at.toISOString(),
          overlaps: this.with(
            (e) => e.hubId === hub.id && e.tool === s.tool && e.session === s.session,
          ),
        })),
      ),
      chats: [...chats].map((chatId) => ({
        chatId,
        overlaps: this.with((e) => e.chatId === chatId),
      })),
    };
  }

  /** 저장소의 이름은 싣지 않는다: 화면에는 겹친 파일이면 된다 */
  private with(mine: (editor: Editor) => boolean) {
    return this.overlaps
      .filter((o) => mine(o.mine))
      .map((o) => ({
        hub: o.other.hub,
        ownerId: o.other.ownerId,
        tool: o.other.tool,
        kind: o.kind,
        files: o.files,
        working: o.working,
        at: o.at.toISOString(),
      }));
  }
}
