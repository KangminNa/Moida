import { BaseRequest, type ColumnReaders, type Unchecked } from '../../platform';
import type { RoomRow } from '../workshop.tables';

// 작업 입력 (docs/작업장.md 12.4). 주인만. 뜻(길이)은 Room의 RULES가, 프로젝트가 있는지는 Service가 본다

/** 주인이 정하는 칸. 보내지 않은 칸은 그대로 */
const COLUMNS: ColumnReaders<RoomRow> = {
  name: (f, n) => f.text(n, 200),
  goal: (f, n) => f.optionalText(n, 2000) ?? '',
  /** null · ""은 프로젝트에서 빼기 */
  project_id: (f, n) => (f.optionalText(n, 36) === null ? null : f.uuid(n)),
  /** 브라우저 작업의 사이트 (C). null · ""은 빼기 */
  site_id: (f, n) => (f.optionalText(n, 36) === null ? null : f.uuid(n)),
  /** 검토 먼저 (W3e-2): 켜기 · 하루 검토 수 */
  review_first: (f, n) => f.boolean(n),
  review_daily: (f, n) => f.integer(n, 1, 100),
  /** 끝내면 템플릿 새 버전 제안 (W4a) */
  retro: (f, n) => f.boolean(n),
};

/**
 * 만들기 { requestId, kind: design · code · browser, name, goal?, projectId?, siteId?, fromVersionId?, handoffNote? }.
 * fromVersionId: 같은 프로젝트의 다른 작업 판 하나를 열면서 넘긴다 (H 넘겨주기, docs/작업장.md 18.3)
 */
export class CreateRoomInput extends BaseRequest {
  private constructor(
    readonly requestId: string,
    readonly kind: string,
    readonly fields: Partial<Unchecked<RoomRow>>,
    readonly fromVersionId: string | null,
    readonly handoffNote: string | null,
  ) {
    super();
  }

  static from(raw: unknown): CreateRoomInput {
    return BaseRequest.read(
      raw,
      (f) =>
        new CreateRoomInput(
          f.uuid('requestId'),
          f.text('kind', 20),
          f.columns(COLUMNS, ['name']),
          f.optionalText('fromVersionId', 36) === null ? null : f.uuid('fromVersionId'),
          f.optionalText('handoffNote', 2000),
        ),
    );
  }

  /** MCP room_open { request_id, project_id, kind, name, goal?, site_id?, from_version_id?, note? } (C2 · H): 프로젝트가 꼭 있어야 */
  static fromTool(raw: unknown): CreateRoomInput {
    const r = (raw ?? {}) as Record<string, unknown>;
    BaseRequest.read(r, (f) => f.uuid('project_id'));
    return CreateRoomInput.from({
      requestId: r.request_id,
      kind: r.kind,
      name: r.name,
      goal: r.goal,
      projectId: r.project_id,
      siteId: r.site_id,
      fromVersionId: r.from_version_id,
      handoffNote: r.note,
    });
  }
}

/** MCP project_rooms { project_id } (C2) */
export class ProjectRoomsInput extends BaseRequest {
  private constructor(readonly projectId: string) {
    super();
  }

  static from(raw: unknown): ProjectRoomsInput {
    return BaseRequest.read(raw, (f) => new ProjectRoomsInput(f.uuid('project_id')));
  }
}

/** 고치기 { version, name?, goal?, projectId?, archived?, talkBudget? (USD · null), reviewFirst?, reviewDaily?, retro? } */
export class EditRoomInput extends BaseRequest {
  private constructor(
    readonly id: string,
    readonly version: number,
    readonly changes: Partial<Unchecked<RoomRow>>,
    readonly archived: boolean | null,
  ) {
    super();
  }

  static from(id: string, raw: unknown): EditRoomInput {
    const body = { ...((raw ?? {}) as object), id } as Record<string, unknown>;
    return BaseRequest.read(body, (f) => {
      const changes = f.columns(COLUMNS);
      // 회원 대화의 이번 달 예산 (USD, W3c): null이면 닫기. 소수라 정수 칸 읽기 대신 값을 직접 본다 (뜻은 Room의 RULES)
      const budget = body.talkBudget;
      if (budget === null) changes.talk_budget_micros = null;
      else if (typeof budget === 'number' && Number.isFinite(budget))
        changes.talk_budget_micros = Math.round(budget * EditRoomInput.MICROS);
      else if (budget !== undefined) f.reject('talkBudget', 'USD 값이나 null이어야 해요');
      const archived = body.archived === undefined ? null : f.boolean('archived');
      return new EditRoomInput(f.uuid('id'), f.version(), changes, archived);
    });
  }

  /** USD 1 = 1,000,000 micros (task의 비용과 같은 단위) */
  private static readonly MICROS = 1_000_000;
}

/** 목록 ?project= */
export class RoomListInput extends BaseRequest {
  private constructor(readonly projectId: string | null) {
    super();
  }

  static from(raw: unknown): RoomListInput {
    return BaseRequest.read(
      raw,
      (f) => new RoomListInput(f.optionalText('project', 36) === null ? null : f.uuid('project')),
    );
  }
}

/** GET api/rooms/board?projectId= (콘솔 K1): 프로젝트 하나의 판 */
export class RoomBoardInput extends BaseRequest {
  private constructor(readonly projectId: string) {
    super();
  }

  static from(raw: unknown): RoomBoardInput {
    return BaseRequest.read(raw, (f) => new RoomBoardInput(f.uuid('projectId')));
  }
}

/** 작업 id 하나 */
export class RoomIdInput extends BaseRequest {
  private constructor(readonly id: string) {
    super();
  }

  static from(id: string): RoomIdInput {
    return BaseRequest.read({ id }, (f) => new RoomIdInput(f.uuid('id')));
  }
}
