import { createHash } from 'node:crypto';
import { RuleViolation } from '../../platform';
import type { HookSetSource } from '../task.tables';

/** before_tool 규칙 하나: 도구 이름(끝의 *는 앞부분이 같은 것) · 입력 칸마다 들어 있어야 하는 글 · 막기(block) 또는 승인 받기(ask) */
export interface HookToolRule {
  tool: string;
  match?: Readonly<Record<string, string>>;
  action: 'block' | 'ask';
  reason: string;
}

/** 훅 선언 한 벌 (task.hook_sets.hooks, 저장소의 .moida/hooks.json과 같은 모양) */
export interface HooksDoc {
  on_start?: { note?: string; run?: readonly string[] };
  before_tool?: readonly HookToolRule[];
  after_change?: readonly string[];
  before_finish?: readonly string[];
  /** 저장소 파일에서 빠졌지만 관리자가 빼기 전까지 지키는 규칙 (HookHold). 선언의 지점이 아니라 서버만 적는다 */
  held?: readonly HookToolRule[];
}

/** 출처가 붙은 규칙 · 명령 (일 기록 · 결과 카드 · 프로젝트 화면이 어느 훅인지 보인다) */
export interface SourcedRule {
  source: HookSetSource;
  rule: HookToolRule;
}

// 에이전트 훅의 규칙 (docs/운영.md D28 · 13.5 P5). 상태 없음.
// 선언만 읽는다: 명령은 서버가 돌리지 않고(원칙 6) 러너가 일의 칸 안에서 돌린다. before_tool은 도구 이름 · 입력의 글 조건만 본다 (코드 없음).
// 일을 굴리는 도구(빌리기 · 끝내기 · 승인 올리기 · 진행 알리기 · 훅 알리기)는 막지 못한다: 막으면 일이 멈춘 채 남는다
// biome-ignore lint/complexity/noStaticOnlyClass: 상태 없는 판단 한 곳. HookSet · HookQuery · HookService가 쓴다
export class HookRules {
  static readonly POINTS = ['on_start', 'before_tool', 'after_change', 'before_finish'] as const;
  static readonly COMMANDS_MAX = 8;
  static readonly COMMAND_MAX = 300;
  static readonly RULES_MAX = 20;
  static readonly NOTE_MAX = 2000;
  static readonly REASON_MAX = 200;
  private static readonly MATCH_MAX = 5;
  private static readonly MATCH_VALUE_MAX = 200;
  private static readonly TOOL = /^[a-z][a-z0-9_]{0,63}\*?$/;
  private static readonly FIELD = /^[a-z_][a-z0-9_]{0,39}$/;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: 명령 한 줄에 제어 문자를 막는다
  private static readonly CONTROL = /[\u0000-\u001f\u007f]/;
  /** 일을 굴리는 도구: 훅이 막지 않는다 */
  static readonly EXEMPT: readonly string[] = [
    'next_jobs',
    'submit_result',
    'release_job',
    'report_progress',
    'request_approval',
    'repo_hooks_save',
  ];

  /** 받은 선언을 검사해 정리한 모양으로 (어긋나면 RuleViolation). 빈 지점은 뺀다 */
  static parse(raw: unknown): HooksDoc {
    if (!HookRules.isRecord(raw)) throw new RuleViolation('훅은 객체예요');
    const unknown = Object.keys(raw).filter(
      (k) => !(HookRules.POINTS as readonly string[]).includes(k),
    );
    if (unknown.length > 0)
      throw new RuleViolation(
        `모르는 훅 지점이에요: ${unknown.join(', ')} (${HookRules.POINTS.join(' · ')})`,
      );
    const doc: {
      on_start?: { note?: string; run?: readonly string[] };
      before_tool?: readonly HookToolRule[];
      after_change?: readonly string[];
      before_finish?: readonly string[];
    } = {};
    if (raw.on_start !== undefined) {
      const start = raw.on_start;
      if (!HookRules.isRecord(start)) throw new RuleViolation('on_start는 { note, run }이에요');
      const note =
        start.note === undefined
          ? ''
          : HookRules.text(start.note, 'on_start.note', HookRules.NOTE_MAX);
      const run = HookRules.commands(start.run, 'on_start.run');
      if (note !== '' || run.length > 0)
        doc.on_start = { ...(note === '' ? {} : { note }), ...(run.length > 0 ? { run } : {}) };
    }
    const rules = HookRules.rules(raw.before_tool);
    if (rules.length > 0) doc.before_tool = rules;
    const change = HookRules.commands(raw.after_change, 'after_change');
    if (change.length > 0) doc.after_change = change;
    const finish = HookRules.commands(raw.before_finish, 'before_finish');
    if (finish.length > 0) doc.before_finish = finish;
    return doc;
  }

  /** 막는 규칙이 먼저, 그다음 승인 받기. 맞는 규칙이 없거나 일을 굴리는 도구면 null */
  static match(
    rules: readonly SourcedRule[],
    tool: string,
    args: Readonly<Record<string, unknown>>,
  ): SourcedRule | null {
    if (HookRules.EXEMPT.includes(tool)) return null;
    const hits = rules.filter((r) => HookRules.hits(r.rule, tool, args));
    return hits.find((r) => r.rule.action === 'block') ?? hits[0] ?? null;
  }

  /** 승인받은 도구 호출을 알아보는 값: 도구 이름과 입력(키 순서 무관) */
  static digest(tool: string, args: Readonly<Record<string, unknown>>): string {
    return createHash('sha256')
      .update(`${tool}\n${HookRules.stable(args)}`)
      .digest('hex')
      .slice(0, 32);
  }

  private static hits(
    rule: HookToolRule,
    tool: string,
    args: Readonly<Record<string, unknown>>,
  ): boolean {
    const named = rule.tool.endsWith('*')
      ? tool.startsWith(rule.tool.slice(0, -1))
      : tool === rule.tool;
    if (!named) return false;
    return Object.entries(rule.match ?? {}).every(([field, needle]) => {
      const value = args[field];
      if (value === undefined || value === null) return false;
      const text = typeof value === 'string' ? value : JSON.stringify(value);
      return text.toLowerCase().includes(needle.toLowerCase());
    });
  }

  private static rules(raw: unknown): HookToolRule[] {
    if (raw === undefined) return [];
    if (!Array.isArray(raw)) throw new RuleViolation('before_tool은 규칙 목록이에요');
    if (raw.length > HookRules.RULES_MAX)
      throw new RuleViolation(`before_tool 규칙은 ${HookRules.RULES_MAX}개까지예요`);
    return raw.map((item, i) => {
      const at = `before_tool[${i}]`;
      if (!HookRules.isRecord(item)) throw new RuleViolation(`${at}은 객체예요`);
      const tool = typeof item.tool === 'string' ? item.tool.trim() : '';
      if (!HookRules.TOOL.test(tool))
        throw new RuleViolation(
          `${at}.tool은 도구 이름이에요 (영문 소문자 · 숫자 · _, 끝에 * 하나)`,
        );
      if (item.action !== 'block' && item.action !== 'ask')
        throw new RuleViolation(`${at}.action은 block · ask 중 하나예요`);
      const reason = HookRules.text(item.reason ?? '', `${at}.reason`, HookRules.REASON_MAX);
      const match = HookRules.matchOf(item.match, at);
      return { tool, ...(match ? { match } : {}), action: item.action, reason };
    });
  }

  private static matchOf(raw: unknown, at: string): Record<string, string> | null {
    if (raw === undefined || raw === null) return null;
    if (!HookRules.isRecord(raw)) throw new RuleViolation(`${at}.match는 { 칸: 글 }이에요`);
    const entries = Object.entries(raw);
    if (entries.length > HookRules.MATCH_MAX)
      throw new RuleViolation(`${at}.match는 ${HookRules.MATCH_MAX}칸까지예요`);
    for (const [field, value] of entries) {
      if (!HookRules.FIELD.test(field))
        throw new RuleViolation(`${at}.match의 칸 이름이 맞지 않아요: ${field}`);
      if (typeof value !== 'string' || value.length < 1 || value.length > HookRules.MATCH_VALUE_MAX)
        throw new RuleViolation(`${at}.match.${field}는 1~${HookRules.MATCH_VALUE_MAX}자 글이에요`);
    }
    return entries.length === 0 ? null : (raw as Record<string, string>);
  }

  private static commands(raw: unknown, at: string): string[] {
    if (raw === undefined) return [];
    if (!Array.isArray(raw)) throw new RuleViolation(`${at}은 명령 목록이에요`);
    if (raw.length > HookRules.COMMANDS_MAX)
      throw new RuleViolation(`${at}은 ${HookRules.COMMANDS_MAX}개까지예요`);
    return raw.map((line, i) => {
      const text = typeof line === 'string' ? line.trim() : '';
      if (text === '' || text.length > HookRules.COMMAND_MAX || HookRules.CONTROL.test(text))
        throw new RuleViolation(`${at}[${i}]은 한 줄 명령이에요 (${HookRules.COMMAND_MAX}자까지)`);
      return text;
    });
  }

  private static text(raw: unknown, at: string, max: number): string {
    if (typeof raw !== 'string') throw new RuleViolation(`${at}은 글이에요`);
    const text = raw.trim();
    if (text.length > max) throw new RuleViolation(`${at}은 ${max}자까지예요`);
    return text;
  }

  private static stable(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map((v) => HookRules.stable(v)).join(',')}]`;
    if (HookRules.isRecord(value))
      return `{${Object.keys(value)
        .sort()
        .map((k) => `${JSON.stringify(k)}:${HookRules.stable(value[k])}`)
        .join(',')}}`;
    return JSON.stringify(value ?? null);
  }

  private static isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }
}
