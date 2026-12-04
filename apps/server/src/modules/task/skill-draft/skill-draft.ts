import { BaseEntity, Conflict, RuleViolation, TableEntity, ValueList } from '../../platform';
import { AgentRoles } from '../agent/agent-roles';
import { PromptTemplates } from '../skill/prompt-templates';
import { Skill } from '../skill/skill';
import { SkillFiles } from '../skill/skill-files';
import { SKILL_DRAFT_ACTION, type SkillDraftNew, type SkillDraftRow } from '../task.tables';
import { SkillDraftDecidedView, SkillDraftView } from './skill-draft.view';
import { SkillRisks } from './skill-risk.policy';

/** 제안의 칸 (MCP propose_skill에서) */
export interface SkillDraftFields {
  requestId: string;
  action: string;
  name: string;
  roles: readonly string[];
  description: string;
  body: string | null;
  sourceUrl: string | null;
  note: string;
}

// 에이전트가 제안한 스킬 바꾸기 하나 (task.skill_drafts, 2026-11-28 역할마다 스킬을 키운다).
//   write: 새 스킬이나 있는 스킬의 새 SKILL.md (앞부분은 서버가 만든다: name · description · moida-where · moida-roles)
//   retire: 안 쓰는 스킬 내리기 (일 종류의 기본 스킬 · 지시문 틀은 내리지 않는다)
// 글은 처음 그대로다 (DB 트리거). 관리자가 스킬 메뉴에서 받아들이거나(adopt) 버린다(dismiss). 받아들이기 전에는 에이전트에게 실리지 않는다.
// 앞부분 · 길이 규칙은 저장소 스킬 검사(scripts/check-skills.mjs)와 같다
export class SkillDraft extends TableEntity<SkillDraftRow, SkillDraftNew> {
  static readonly WRITE = 'write';
  static readonly RETIRE = 'retire';
  /** 에이전트의 제안으로 쌓은 콘솔 판의 메모 앞머리 (관리자가 쓴 판과 가른다, SkillPilot.ownerNeeded) */
  static readonly AGENT_NOTE = '에이전트의 제안';
  /** 일 하나가 낼 수 있는 제안 */
  static readonly PER_TASK_MAX = 3;
  /** CHANGELOG.md에 남기는 글자 수 */
  private static readonly CHANGELOG_MAX = 8000;
  /** SKILL.md 본문 줄 수 (앞부분을 더해 500줄 안) */
  static readonly BODY_LINES_MAX = 490;
  private static readonly NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;

  /** 새 제안. base는 지금 판의 해시 (새 스킬이면 null) */
  static open(
    spaceId: string,
    taskId: string | null,
    agentId: string | null,
    f: SkillDraftFields,
    base: string | null,
    now: Date,
  ): SkillDraft {
    if (!ValueList.has(SKILL_DRAFT_ACTION, f.action))
      throw new RuleViolation(`action은 ${SKILL_DRAFT_ACTION.join(' · ')} 중 하나예요`);
    if (!SkillDraft.NAME.test(f.name) || f.name === PromptTemplates.SKILL)
      throw new RuleViolation(
        '스킬 이름은 영문 소문자 · 숫자 · -예요 (지시문 틀은 제안하지 않아요)',
      );
    const writing = f.action === SkillDraft.WRITE;
    if (!writing && base === null) throw new RuleViolation(`없는 스킬은 내리지 않아요: ${f.name}`);
    if (!writing && Skill.fixed(f.name))
      throw new RuleViolation(`${f.name}은(는) 일 종류의 기본 스킬이라 내리지 않아요`);
    const description = SkillDraft.descriptionOf(f.description, writing);
    const body = writing ? SkillDraft.bodyOf(f.body) : null;
    const draft = new SkillDraft(
      {
        id: BaseEntity.newId(),
        space_id: spaceId,
        task_id: taskId,
        agent_id: agentId,
        request_id: f.requestId,
        action: f.action,
        name: f.name,
        roles: SkillDraft.rolesOf(f.roles),
        description,
        body,
        source_url: f.sourceUrl,
        base_hash: base,
        note: f.note.trim(),
        status: 'open',
        created_at: now,
        updated_at: now,
      },
      true,
    );
    return draft;
  }

  static restore(row: SkillDraftRow): SkillDraft {
    return new SkillDraft(row);
  }

  get name(): string {
    return this.row.name;
  }

  get writes(): boolean {
    return this.row.action === SkillDraft.WRITE;
  }

  /** 제안한 에이전트 (스킬 시험은 다른 에이전트가 한다). 관리자가 바깥에서 가져온 제안(P7)이면 null */
  get agentId(): string | null {
    return this.row.agent_id;
  }

  /** 정한 제안인가 (받아들임 · 버림) */
  get decided(): boolean {
    return this.row.status === 'adopted' || this.row.status === 'dismissed';
  }

  /** 제안한 일. 관리자가 바깥에서 가져온 제안(P7)이면 null */
  get taskId(): string | null {
    return this.row.task_id;
  }

  /** 제안할 때 본 지금 판의 해시 (새 스킬이면 null) */
  get baseHash(): string | null {
    return this.row.base_hash;
  }

  /** 받아들일 때 쓰는 메모 (콘솔 버전의 note) */
  get adoptNote(): string {
    const from = this.row.source_url ? ` · 출처 ${this.row.source_url}` : '';
    return `${SkillDraft.AGENT_NOTE}${from}${this.row.note ? `: ${this.row.note}` : ''}`.slice(
      0,
      Skill.NOTE_MAX,
    );
  }

  /**
   * 새 판의 파일: 서버가 만든 앞부분 + 제안의 본문, 참고 글(references/)은 지금 판 그대로.
   * 파일 규칙(경로 · 크기 · 앞부분)은 SkillFiles.of가 본다
   */
  files(current: SkillFiles | null): SkillFiles {
    const r = this.row;
    const head = [
      '---',
      `name: ${r.name}`,
      `description: ${r.description}`,
      'moida-where: runner',
      ...(r.roles.length > 0 ? [`moida-roles: ${r.roles.join(', ')}`] : []),
      '---',
      '',
    ].join('\n');
    const references = Object.entries(current?.toRecord() ?? {}).filter(
      ([path]) => path !== SkillFiles.ENTRY && path !== SkillFiles.CHANGELOG,
    );
    return SkillFiles.of(r.name, {
      ...Object.fromEntries(references),
      [SkillFiles.ENTRY]: `${head}${r.body ?? ''}\n`,
      [SkillFiles.CHANGELOG]: SkillDraft.changelog(
        current?.toRecord()[SkillFiles.CHANGELOG] ?? null,
        r,
      ),
    });
  }

  /**
   * CHANGELOG.md에 이 제안 한 줄을 맨 위에 더한다 (Moida 2 S4c, docs/운영.md 5.1): 날 · 제안한 일 · 메모.
   * 오래된 줄은 CHANGELOG_MAX 글자를 넘으면 뒤에서 뺀다 (판마다 전체가 남아 있다)
   */
  private static changelog(old: string | null, r: SkillDraftRow): string {
    const by = r.task_id
      ? `에이전트의 제안 (일 ${r.task_id.slice(0, 8)})`
      : `가져옴 (${r.source_url ?? ''})`;
    const line = `- ${r.created_at.toISOString().slice(0, 10)} ${by}: ${
      r.note.replace(/\s+/g, ' ').trim().slice(0, 200) || r.description.slice(0, 200)
    }`;
    const before = (old ?? '').split('\n').filter((l) => l.startsWith('- '));
    const lines = [line];
    let size = line.length;
    for (const l of before) {
      if (size + l.length > SkillDraft.CHANGELOG_MAX) break;
      lines.push(l);
      size += l.length;
    }
    return `${lines.join('\n')}\n`;
  }

  /** 시범으로 (Moda 2 S4c): 새 판이 일의 일부에 쓰인다. 결정은 시범이 끝날 때 (반영 adopt · 되돌림 dismiss) */
  startPilot(revision: number, now: Date): void {
    if (this.row.status !== 'open') throw new Conflict('이미 정한 제안이에요');
    this.put('status', 'piloting');
    this.put('revision', revision);
    this.put('updated_at', now);
  }

  /** 시범 중인가 */
  get piloting(): boolean {
    return this.row.status === 'piloting';
  }

  /** 바깥 공개 스킬을 고쳐 왔으면 그 출처 */
  get sourceUrl(): string | null {
    return this.row.source_url;
  }

  /** 서버 검사의 주의 (SkillRisks) */
  get warnings(): string[] {
    return SkillRisks.warnings(this.row.body ?? '');
  }

  /** 받아들임. revision은 생긴 콘솔 버전 (내리기는 null) */
  adopt(revision: number | null, now: Date): void {
    this.assertOpen();
    this.put('status', 'adopted');
    this.put('revision', revision);
    this.put('decided_at', now);
    this.put('updated_at', now);
  }

  dismiss(now: Date): void {
    this.assertOpen();
    this.put('status', 'dismissed');
    this.put('decided_at', now);
    this.put('updated_at', now);
  }

  view(): SkillDraftView {
    return new SkillDraftView(this.row, SkillRisks.warnings(this.row.body ?? ''));
  }

  decidedView(): SkillDraftDecidedView {
    return new SkillDraftDecidedView(this.row);
  }

  /** 정하기 전인가: 기다리는 제안이나 시범 중인 제안 */
  private assertOpen(): void {
    if (this.row.status !== 'open' && this.row.status !== 'piloting')
      throw new Conflict('이미 정한 제안이에요');
  }

  /** 언제 쓰는지 한 줄 (저장소 스킬 검사와 같다: 1~1024자, < > 없음, write면 "쓴다"가 들어 있다) */
  private static descriptionOf(text: string, writing: boolean): string {
    const line = text.replace(/\s+/g, ' ').trim();
    if (line.length < 1 || line.length > 1024)
      throw new RuleViolation('use_when은 1~1024자 한 줄이에요');
    if (/[<>]/.test(line)) throw new RuleViolation('use_when에 < > 를 쓰지 않아요');
    if (writing && !line.includes('쓴다'))
      throw new RuleViolation('use_when에 언제 쓰는지("…할 때 쓴다")를 적어요');
    return line;
  }

  private static bodyOf(body: string | null): string {
    const text = (body ?? '').replace(/\r\n/g, '\n').trim();
    if (text === '') throw new RuleViolation('write는 본문(body)이 있어야 해요');
    if (text.startsWith('---'))
      throw new RuleViolation('본문에 앞부분(---)을 넣지 않아요 (서버가 만든다)');
    if (text.split('\n').length > SkillDraft.BODY_LINES_MAX)
      throw new RuleViolation(`본문은 ${SkillDraft.BODY_LINES_MAX}줄까지예요`);
    const blocked = SkillRisks.blocking(text);
    if (blocked.length > 0)
      throw new RuleViolation(`받지 않는 글이 있어요: ${blocked.join(' · ')}`);
    return text;
  }

  private static rolesOf(roles: readonly string[]): string[] {
    const unknown = roles.filter((r) => !AgentRoles.KEYS.includes(r));
    if (unknown.length > 0)
      throw new RuleViolation(`roles는 ${AgentRoles.KEYS.join(' · ')} 중에서 골라요`);
    return [...new Set(roles)];
  }
}
