import type { SessionMeta } from '@moida/transcript';
import { BaseEntity, Conflict, RuleViolation, TableEntity, ValueList } from '../../platform';
import {
  SESSION_PARENT_KIND,
  type SessionNew,
  type SessionRow,
  type SessionTool,
} from '../session.tables';
import { SessionParsePolicy } from './session-parse.policy';

/** 409 session_gap: 조각이 지금까지 받은 끝(expected)에서 시작하지 않았다. 올리는 쪽은 expected부터 다시 보낸다 */
export class SessionGap extends Conflict {
  constructor(readonly expected: number) {
    super(`받은 원본은 ${expected}바이트까지예요. 그 자리부터 다시 보내 주세요`);
    this.because('session_gap');
  }

  override toJSON(): object {
    return { ...super.toJSON(), expected: this.expected };
  }
}

// 세션 하나 = 기기 하나의 세션 파일 하나 (session.sessions, S1b 2026-12-16, docs/세션.md 4장).
// 서버 러너가 넣는 Moda의 CLI 세션은 origin moda로 그 일 · 대화를 든다 (S1c, 러너도 기기라 device_id는 그 러너).
// 원본은 바이트 자리로 이어 붙이기만 한다: 조각은 지금 끝(raw_bytes)에서 시작해야 하고, 이미 받은 같은 조각은 겹침으로 본다.
// 세션 정보(cwd · 브랜치 · 모델 · 제목 · 부모)는 파서가 원본에서 읽은 것을 그대로 적는다 (사람이 고치는 칸이 없다)
export class Session extends TableEntity<SessionRow, SessionNew> {
  static open(
    spaceId: string,
    deviceId: string,
    tool: SessionTool,
    fileKey: string,
    now: Date,
    /** 서버 러너가 넣는 Moda 세션이면 그 일 (S1c) */
    taskId: string | null = null,
    /** 허브 앱이 올리는 그 컴퓨터의 L2 세션인가 (H1, origin hub) */
    fromHub = false,
    /** 올린 기기의 팀원 (O5a). null이면 관리자 */
    ownerId: string | null = null,
  ): Session {
    return new Session(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        device_id: deviceId,
        owner_id: ownerId,
        tool,
        file_key: fileKey,
        origin: taskId !== null ? 'moda' : fromHub ? 'hub' : 'device',
        task_id: taskId,
        raw_bytes: 0,
        line_count: 0,
        parse_rev: SessionParsePolicy.REV,
        parse_state: null,
        version: 1,
        created_at: now,
        updated_at: now,
      },
      true,
    );
  }

  static restore(row: SessionRow): Session {
    return new Session(row);
  }

  get tool(): SessionTool {
    return this.row.tool;
  }

  get rawBytes(): number {
    return this.row.raw_bytes;
  }

  get lineCount(): number {
    return this.row.line_count;
  }

  get sourceId(): string | null {
    return this.row.source_id;
  }

  get parseState(): unknown {
    return this.row.parse_state;
  }

  get stale(): boolean {
    return this.row.parse_rev < SessionParsePolicy.REV;
  }

  /** 저장소를 적는다. 모르면(옛 앱 · git이 아닌 폴더) 그대로 */
  placed(repo: string | null): void {
    if (repo !== null && repo !== this.row.repo) this.put('repo', repo);
  }

  /** 세션 파일 바깥에서 받은 제목 (S1e, Codex). 다시 파싱해도 남는다 */
  name(title: string | null): void {
    if (title !== null && title !== this.row.given_title) this.put('given_title', title);
  }

  /**
   * 이 조각을 넣는 쪽이 세션의 출처와 맞는가: 기기의 세션에는 일 없이, Moda 세션에는 그 세션을 이어 가는 일과 함께 (S1c).
   * Moda 세션은 재개하면 여러 일에 걸쳐 자라서 마지막 일 · 대화를 적는다 (대화는 처음 것을 지운 적 없이 채우기만)
   */
  madeBy(taskId: string | null, chatId: string | null): void {
    if ((taskId !== null) !== (this.row.origin === 'moda'))
      throw new RuleViolation(
        taskId === null ? '서버 러너의 세션이에요' : '기기가 올린 세션이에요',
      );
    if (taskId === null) return;
    this.put('task_id', taskId);
    if (chatId !== null && this.row.chat_id === null) this.put('chat_id', chatId);
  }

  /**
   * 조각 [from, to)를 받을 수 있는가: 지금 끝에서 시작하면 true(이어 붙임), 이미 받은 같은 조각이면 false(겹침).
   * sameTo: 같은 자리에서 시작한 조각이 이미 있으면 그 끝. 그 밖은 409 session_gap
   */
  accepts(from: number, to: number, sameTo: number | null): boolean {
    if (from === this.row.raw_bytes) return true;
    if (from < this.row.raw_bytes && sameTo === to) return false;
    throw new SessionGap(this.row.raw_bytes);
  }

  /**
   * 받은 조각을 읽은 결과를 적는다: 끝 · 줄 수 · 파서 상태 · 세션 정보. 파서의 판은 그대로 둔다: 옛 판의 세션에 조각이
   * 붙어도 앞부분은 옛 판이라 다시 파싱할 차례로 남아야 한다
   */
  advance(to: number, added: number, state: unknown, meta: SessionMeta, now: Date): void {
    this.put('raw_bytes', to);
    this.put('line_count', this.row.line_count + added);
    this.read(state, meta, this.row.line_count, now);
  }

  /** 원본에서 다시 만든 결과를 적는다 (지금 파서의 판으로) */
  reparsed(state: unknown, meta: SessionMeta, lineCount: number, now: Date): void {
    this.put('parse_rev', SessionParsePolicy.REV);
    this.read(state, meta, lineCount, now);
  }

  private read(state: unknown, meta: SessionMeta, lineCount: number, now: Date): void {
    this.put('parse_state', state);
    this.put('line_count', lineCount);
    this.put('source_id', meta.sourceId);
    this.put('cwd', meta.cwd);
    this.put('branch', meta.branch);
    this.put('cli_version', meta.cliVersion);
    this.put('model', meta.model);
    this.put('title', meta.title);
    this.put('started_at', SessionParsePolicy.dateOf(meta.startedAt));
    this.put('last_at', SessionParsePolicy.dateOf(meta.lastAt));
    const parent = meta.parent;
    this.put('parent_source_id', parent?.sourceId ?? null);
    this.put(
      'parent_kind',
      parent && ValueList.has(SESSION_PARENT_KIND, parent.kind) ? parent.kind : null,
    );
    if (!parent) this.put('parent_id', null);
    this.put('updated_at', now);
  }

  /** 같은 기기에서 찾은 부모 세션 (없으면 그대로: 부모가 뒤에 올라오면 그때 잇는다) */
  linkParent(parentId: string | null): void {
    if (parentId && parentId !== this.id) this.put('parent_id', parentId);
  }
}
