import { RuleViolation } from '../../platform';

/** 명령의 칸 하나 (commands.params의 한 줄) */
export interface CommandParam {
  readonly name: string;
  readonly summary: string;
  readonly required: boolean;
  readonly default?: string;
}

// 명령의 틀을 펼친다 (T8 2026-12-18, docs/허브.md 5e장). 틀은 hub_run의 script에서 goal을 뺀 것이고,
// 글자 칸에 {이름} 자리가 있다. 자리는 {이름} · {이름.host}(주소의 호스트) · {이름.dir}(경로의 폴더) · {이름.enc}(주소에 넣을 글).
// 글자 칸 전체가 {이름} 하나면 값의 모양(글자 · 수 · 글자 배열) 그대로 넣고, 비운 칸(선택 칸)이면 그 칸 · 그 줄을 뺀다.
// 모양 검사는 펼친 뒤 ScriptPlanInput이, 권한 · 범위는 ScriptGate와 허브가 그대로 본다 (명령은 지름길이 아니다)
export class CommandTemplate {
  private static readonly SLOT = /\{([a-z][a-z0-9_]{0,39})(?:\.(host|dir|enc))?\}/g;
  private static readonly WHOLE = /^\{([a-z][a-z0-9_]{0,39})(?:\.(host|dir|enc))?\}$/;
  /** 값 하나의 한도 (글자 배열은 합쳐서) */
  static readonly VALUE_MAX = 4000;
  /** 비운 칸 (펼친 뒤 빠진다) */
  private static readonly GONE = Symbol('gone');

  /** 틀이 쓰는 자리 이름들 */
  static slots(template: unknown): Set<string> {
    const found = new Set<string>();
    const walk = (v: unknown): void => {
      if (typeof v === 'string')
        for (const m of v.matchAll(CommandTemplate.SLOT)) found.add(m[1] ?? '');
      else if (Array.isArray(v)) v.forEach(walk);
      else if (v && typeof v === 'object') Object.values(v).forEach(walk);
    };
    walk(template);
    return found;
  }

  /** 틀의 자리가 모두 칸에 있고 칸 이름이 겹치지 않는가 (저장 전에) */
  static check(template: unknown, params: readonly CommandParam[]): void {
    const names = params.map((p) => p.name);
    if (new Set(names).size !== names.length) throw new RuleViolation('칸 이름이 겹쳐요');
    const missing = [...CommandTemplate.slots(template)].filter((s) => !names.includes(s));
    if (missing.length > 0)
      throw new RuleViolation(
        `틀의 자리 ${missing.map((m) => `{${m}}`).join(' · ')}가 칸에 없어요`,
      );
  }

  /** 값을 넣어 펼친다. 빠진 필수 칸 · 모르는 칸 · 읽을 수 없는 주소는 RuleViolation(missing_arg · unknown_arg · bad_arg) */
  static fill(
    template: unknown,
    params: readonly CommandParam[],
    args: Readonly<Record<string, unknown>>,
  ): Record<string, unknown> {
    const unknown = Object.keys(args).filter((k) => !params.some((p) => p.name === k));
    if (unknown.length > 0)
      throw new RuleViolation(`모르는 칸이에요: ${unknown.join(', ')}`).because('unknown_arg');
    const values = new Map<string, string | number | boolean | string[] | null>();
    for (const p of params) {
      const value = CommandTemplate.valueOf(p, args[p.name]);
      if (value === null && p.required)
        throw new RuleViolation(`${p.name} 칸이 필요해요`).because('missing_arg');
      values.set(p.name, value);
    }
    const out = CommandTemplate.walk(template, values);
    return (out && typeof out === 'object' ? out : {}) as Record<string, unknown>;
  }

  /** Moda가 목표를 주지 않았을 때 스크립트의 goal: 명령 이름과 값 (500자) */
  static goalOf(name: string, args: Readonly<Record<string, unknown>>): string {
    const shown = Object.entries(args).map(
      ([k, v]) => `${k}=${typeof v === 'string' ? v : JSON.stringify(v)}`,
    );
    return `${name} ${shown.join(' ')}`.trim().slice(0, 500);
  }

  private static valueOf(
    p: CommandParam,
    raw: unknown,
  ): string | number | boolean | string[] | null {
    const v = raw === undefined || raw === null || raw === '' ? (p.default ?? null) : raw;
    if (v === null || v === '') return null;
    const ok =
      typeof v === 'string' ||
      typeof v === 'number' ||
      typeof v === 'boolean' ||
      (Array.isArray(v) && v.every((x) => typeof x === 'string'));
    if (!ok) throw new RuleViolation(`${p.name}은 글자 · 수 · 글자 배열이에요`).because('bad_arg');
    if (JSON.stringify(v).length > CommandTemplate.VALUE_MAX)
      throw new RuleViolation(`${p.name}이 너무 길어요`).because('bad_arg');
    return v as string | number | boolean | string[];
  }

  private static walk(
    v: unknown,
    values: ReadonlyMap<string, string | number | boolean | string[] | null>,
  ): unknown {
    if (typeof v === 'string') {
      const whole = CommandTemplate.WHOLE.exec(v);
      if (whole) {
        const value = values.get(whole[1] ?? '') ?? null;
        if (value === null) return CommandTemplate.GONE;
        return whole[2] ? CommandTemplate.pipe(String(value), whole[2]) : value;
      }
      return v.replace(CommandTemplate.SLOT, (_, name: string, pipe?: string) => {
        const value = values.get(name) ?? null;
        const text = value === null ? '' : Array.isArray(value) ? value.join(' ') : String(value);
        return pipe ? CommandTemplate.pipe(text, pipe) : text;
      });
    }
    if (Array.isArray(v))
      return v
        .map((x) => CommandTemplate.walk(x, values))
        .filter((x) => x !== CommandTemplate.GONE);
    if (v && typeof v === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, x] of Object.entries(v)) {
        const filled = CommandTemplate.walk(x, values);
        if (filled !== CommandTemplate.GONE) out[k] = filled;
      }
      return out;
    }
    return v;
  }

  private static pipe(text: string, pipe: string): string {
    if (text === '') return '';
    if (pipe === 'enc') return encodeURIComponent(text);
    if (pipe === 'dir') {
      const path = text.replace(/\\/g, '/').replace(/\/+$/, '');
      const cut = path.lastIndexOf('/');
      return cut <= 0
        ? '/'
        : /^[A-Za-z]:$/.test(path.slice(0, cut))
          ? `${path.slice(0, cut)}/`
          : path.slice(0, cut);
    }
    try {
      return new URL(text).hostname;
    } catch {
      throw new RuleViolation(`읽을 수 없는 주소예요: ${text.slice(0, 100)}`).because('bad_arg');
    }
  }
}
