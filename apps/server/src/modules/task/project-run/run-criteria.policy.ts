import { RuleViolation } from '../../platform';
import type { ReviewTrail } from '../chat/chat.view';
import type { WorkItemRow } from '../task.tables';

/** 끝 조건 하나 (project_runs.done의 항목). 일감 · 검토 · 명령(R2), PR CI · 브라우저 확인은 R4 */
export interface RunCriterion {
  readonly kind: string;
  /** work_items: 이 일감들만 (비우면 프로젝트의 버리지 않은 일감 모두) */
  readonly ids?: readonly string[];
  /** review: 검토 에이전트와 Moda 판단이 함께 채점할 줄 */
  readonly items?: readonly string[];
  /** command: 프로젝트 명령의 이름 (projects.commands의 키, 예: test) */
  readonly name?: string;
}

/** 회차마다 서버가 따진 결과 한 줄 (project_run_checks.results의 항목) */
export interface RunCheckResult {
  readonly kind: string;
  readonly ok: boolean;
  readonly note: string;
}

/** 끝 조건을 따질 때 서버가 읽어 오는 것 */
export interface RunFacts {
  readonly workItems: readonly Pick<WorkItemRow, 'id' | 'title' | 'status'>[];
  /** 이번 회차의 검토 루프 기록 (회차가 검토 루프를 지나지 못했으면 null) */
  readonly trail: ReviewTrail | null;
  /** 프로젝트의 명령 (projects.commands) */
  readonly commands: Readonly<Record<string, string>>;
  /** 실행을 시작한 뒤 끝난 가장 최근 코드 작업의 검사 (러너가 칸에서 돌린 것, result.checks). 없으면 null */
  readonly checks: readonly RunCodeCheck[] | null;
}

/** 코드 작업 결과의 검사 한 줄 (러너의 StageCheck가 보낸 것) */
export interface RunCodeCheck {
  readonly name: string;
  readonly ok: boolean;
  readonly how: string;
  readonly tail: string;
}

// 끝까지 모드의 끝 조건 (2026-12-11, docs/운영.md 13.7). 끝은 AI가 선언하지 않고 서버가 매 회차 이 조건으로 따진다.
// 기계로 따지는 조건(work_items · command, R4부터 pr_ci · browser_check)이 하나는 있어야 한다:
// 검토(review)만 있으면 AI의 판정만으로 끝나기 때문이다
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳
export class RunCriteria {
  static readonly WORK_ITEMS = 'work_items';
  static readonly REVIEW = 'review';
  static readonly COMMAND = 'command';
  private static readonly KINDS: readonly string[] = [
    RunCriteria.WORK_ITEMS,
    RunCriteria.REVIEW,
    RunCriteria.COMMAND,
  ];
  /** 기계로 따지는 조건: 하나는 있어야 한다 */
  private static readonly MACHINE: readonly string[] = [
    RunCriteria.WORK_ITEMS,
    RunCriteria.COMMAND,
  ];
  /** R4에서 여는 조건: 받지 않고 까닭을 알린다 */
  private static readonly LATER: readonly string[] = ['pr_ci', 'browser_check'];
  /** 명령 이름 (projects.commands의 키와 같은 모양) */
  private static readonly NAME = /^[a-z][a-z0-9_-]{0,39}$/;
  /** 떨어진 검사의 출력 끝부분: 다음 회차가 읽는다 */
  private static readonly TAIL_MAX = 1_500;
  /** 바뀐 시험 파일로 보는 경로 (끝 카드에 싣는다: AI가 시험을 느슨하게 고쳐 통과했는지 사람이 본다) */
  private static readonly TEST_PATH =
    /(^|\/)(tests?|__tests__|specs?|e2e)\/|\.(test|spec)\.[a-z0-9]+$|(^|\/)playwright\.config\./i;
  static readonly MAX = 10;
  static readonly IDS_MAX = 50;
  static readonly ITEMS_MAX = 10;
  static readonly LINE_MAX = 300;
  private static readonly UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

  /** 들어온 조건을 거른다. 어긋나면 RuleViolation (422) */
  static parse(done: readonly RunCriterion[]): RunCriterion[] {
    if (done.length === 0 || done.length > RunCriteria.MAX)
      throw new RuleViolation(`끝 조건은 1~${RunCriteria.MAX}개예요`).because('done');
    const parsed = done.map((c) => RunCriteria.one(c));
    if (!parsed.some((c) => RunCriteria.MACHINE.includes(c.kind)))
      throw new RuleViolation(
        '기계로 따지는 조건(work_items · command)이 하나는 있어야 해요. 검토만으로는 끝을 정하지 않아요',
      ).because('done');
    if (parsed.filter((c) => c.kind === RunCriteria.REVIEW).length > 1)
      throw new RuleViolation('review 조건은 하나만 둬요').because('done');
    return parsed;
  }

  /** command 조건의 이름이 프로젝트 명령에 있는가 (시작할 때) */
  static assertCommands(
    criteria: readonly RunCriterion[],
    commands: Readonly<Record<string, string>>,
  ): void {
    for (const c of criteria) {
      if (c.kind !== RunCriteria.COMMAND || c.name === undefined) continue;
      if (!commands[c.name])
        throw new RuleViolation(
          `프로젝트 명령에 ${c.name}이 없어요. 프로젝트의 명령에 먼저 적어요`,
        ).because('done');
    }
  }

  /** 올린 파일 가운데 시험 파일 (끝 카드에 싣는다) */
  static testFiles(files: readonly string[]): string[] {
    return [...new Set(files.filter((f) => RunCriteria.TEST_PATH.test(f)))];
  }

  /** 저장된 조건 (done 칸, parse를 지난 값) */
  static restore(done: unknown): RunCriterion[] {
    return Array.isArray(done) ? (done as RunCriterion[]) : [];
  }

  /** 회차마다 조건마다 통과했는가 */
  static judge(criteria: readonly RunCriterion[], facts: RunFacts): RunCheckResult[] {
    return criteria.map((c) => {
      if (c.kind === RunCriteria.WORK_ITEMS) return RunCriteria.workItems(c, facts.workItems);
      if (c.kind === RunCriteria.COMMAND) return RunCriteria.command(c, facts);
      return RunCriteria.review(facts.trail);
    });
  }

  /** 검토 · Moda 판단의 완료 조건에 더할 줄 (review 조건의 줄) */
  static reviewLines(criteria: readonly RunCriterion[]): readonly string[] {
    return criteria.flatMap((c) => (c.kind === RunCriteria.REVIEW ? (c.items ?? []) : []));
  }

  /** 지시문에 싣는 조건 한 줄 */
  static label(c: RunCriterion): string {
    if (c.kind === RunCriteria.REVIEW)
      return `검토 통과: ${(c.items ?? []).join(' / ') || '검토 루프'}`;
    if (c.kind === RunCriteria.COMMAND) return `명령 ${c.name} 통과 (코드 작업의 검사)`;
    return c.ids?.length ? `일감 ${c.ids.length}개 끝` : '프로젝트의 일감 모두 끝';
  }

  private static one(c: RunCriterion): RunCriterion {
    if (RunCriteria.LATER.includes(c.kind))
      throw new RuleViolation(
        `${c.kind}는 아직 따지지 못해요 (지금은 work_items · command · review)`,
      ).because('done');
    if (!RunCriteria.KINDS.includes(c.kind))
      throw new RuleViolation(`모르는 끝 조건이에요: ${c.kind}`).because('done');
    if (c.kind === RunCriteria.COMMAND) {
      const name = c.name?.trim() ?? '';
      if (!RunCriteria.NAME.test(name))
        throw new RuleViolation('command에는 프로젝트 명령의 이름(예: test)을 적어요').because(
          'done',
        );
      return { kind: c.kind, name };
    }
    if (c.kind === RunCriteria.WORK_ITEMS) {
      const ids = [...new Set(c.ids ?? [])];
      if (ids.length > RunCriteria.IDS_MAX || ids.some((id) => !RunCriteria.UUID.test(id)))
        throw new RuleViolation(`일감 id는 ${RunCriteria.IDS_MAX}개까지예요`).because('done');
      return ids.length > 0 ? { kind: c.kind, ids } : { kind: c.kind };
    }
    const items = (c.items ?? []).map((l) => l.trim()).filter(Boolean);
    if (items.length === 0 || items.length > RunCriteria.ITEMS_MAX)
      throw new RuleViolation(`review의 줄은 1~${RunCriteria.ITEMS_MAX}개예요`).because('done');
    if (items.some((l) => l.length > RunCriteria.LINE_MAX))
      throw new RuleViolation(`review의 줄은 ${RunCriteria.LINE_MAX}자까지예요`).because('done');
    return { kind: c.kind, items };
  }

  private static workItems(c: RunCriterion, rows: RunFacts['workItems']): RunCheckResult {
    const kind = RunCriteria.WORK_ITEMS;
    const picked = c.ids?.length
      ? c.ids.map((id) => rows.find((r) => r.id === id) ?? null)
      : rows.filter((r) => r.status !== 'dropped');
    if (picked.length === 0) return { kind, ok: false, note: '일감이 없어요' };
    const missing = picked.filter((r) => r === null).length;
    if (missing > 0) return { kind, ok: false, note: `프로젝트에 없는 일감 ${missing}개` };
    const open = picked.filter((r) => r !== null && r.status !== 'done');
    if (open.length === 0) return { kind, ok: true, note: `일감 ${picked.length}개 끝` };
    const names = open.slice(0, 3).map((r) => r?.title);
    return {
      kind,
      ok: false,
      note: `남은 일감 ${open.length}/${picked.length}: ${names.join(', ')}`,
    };
  }

  /** 실행을 시작한 뒤 가장 최근 코드 작업에서 그 명령이 통과했는가 (러너가 돌린 검사, AI의 말이 아니다) */
  private static command(c: RunCriterion, facts: RunFacts): RunCheckResult {
    const kind = RunCriteria.COMMAND;
    const line = facts.commands[c.name ?? ''];
    if (!line) return { kind, ok: false, note: `프로젝트 명령에 ${c.name}이 없어요` };
    if (facts.checks === null)
      return { kind, ok: false, note: '실행을 시작한 뒤 끝난 코드 작업이 없어요' };
    const found = facts.checks.find((k) => k.name === line);
    if (found === undefined)
      return { kind, ok: false, note: `최근 코드 작업에서 \`${line}\`가 돌지 않았어요` };
    if (found.ok) return { kind, ok: true, note: `\`${line}\` 통과` };
    const tail = found.tail.slice(-RunCriteria.TAIL_MAX);
    return { kind, ok: false, note: `\`${line}\` 실패 (${found.how})${tail ? `\n${tail}` : ''}` };
  }

  private static review(trail: ReviewTrail | null): RunCheckResult {
    const kind = RunCriteria.REVIEW;
    if (trail === null) return { kind, ok: false, note: '검토 루프를 지나지 않았어요' };
    if (trail.passed) return { kind, ok: true, note: '검토 루프 통과' };
    const failed = trail.rounds.at(-1)?.find((s) => !s.ok);
    const notes = failed?.notes.slice(0, 2).join(' / ');
    return { kind, ok: false, note: notes || `검토 루프 멈춤 (${trail.stopped ?? '끝나지 못함'})` };
  }
}
