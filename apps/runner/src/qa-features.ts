// 앱 QA의 기능 목록 (2026-11-29, docs/스토어.md 16장). 앱 코드를 만든 에이전트가 묶음의 qa/features.json에 적는다:
// 기능마다 이름 · 누가 쓰는지 · 화면 경로 · 누르는 순서 · 기대 결과. 방문자에게는 나가지 않는다 (design.md와 같다).
// 러너가 이 목록으로 데이터 길(직접 · 함수)을 맞춰 보고(QaStatic) 기능마다 실제로 눌러 본다(AppQa).

/** 기대한 데이터 쓰기: 어느 표에 무슨 일이 어떤 길로 (direct: 화면의 moida.from, fn:<이름>: 앱 함수) */
export class QaRow {
  constructor(
    readonly table: string,
    readonly op: 'insert' | 'update' | 'delete',
    readonly via: string,
  ) {}

  /** 함수 길이면 그 함수 이름, 직접이면 null */
  get fn(): string | null {
    return this.via.startsWith('fn:') ? this.via.slice(3) : null;
  }

  /** 화면에 보일 데이터 길 ("reviews 직접 쓰기" · "openPost 함수" · "notices 관리자 쓰기") */
  get label(): string {
    const op = { insert: '쓰기', update: '고치기', delete: '지우기' }[this.op];
    if (this.via === QaRow.ADMIN) return `${this.table} 관리자 ${op}`;
    return this.fn === null ? `${this.table} 직접 ${op}` : `${this.fn} 함수 (${this.table} ${op})`;
  }

  /** 관리자가 콘솔(앱 관리 › 데이터)에서 넣고 지운 길 */
  static readonly ADMIN = 'admin';
}

/**
 * 바깥 연동의 테스트용 응답 (2026-11-29): 함수의 outbound fetch는 호스트마다, moida.module은 "플러그인.동작"마다,
 * 화면의 지도는 위치를 찾지 못할 장소(map.missing).
 * 적지 않은 것은 기본(200 빈 JSON · 빈 객체). QA는 실제 바깥 호출 · 메일 발송을 하지 않는다
 */
export class QaResponses {
  constructor(
    readonly outbound: Readonly<Record<string, { status: number; body: unknown }>> = {},
    readonly modules: Readonly<Record<string, unknown>> = {},
    /** 지도가 위치를 찾지 못한 것으로 칠 장소 이름 (주소로 찾는 장소만 해당. 좌표가 있는 장소는 늘 핀이 된다) */
    readonly mapMissing: readonly string[] = [],
  ) {}

  toJSON(): object {
    return { outbound: this.outbound, modules: this.modules, map: { missing: this.mapMissing } };
  }
}

/**
 * 순서 하나. click: 누를 것(css나 보이는 글자), fill: 칸(css)과 값, as: 바꿀 사람, expect: 보일 글자,
 * admin: 관리자의 콘솔 일(target insert · delete · call, value 표나 함수, data 값 · 조건 · 입력),
 * run: 화면 밖 계기로 함수 부르기(target schedule · webhook, value 함수, data 입력)
 */
export class QaStep {
  constructor(
    readonly kind:
      | 'click'
      | 'fill'
      | 'as'
      | 'expect'
      | 'expectRow'
      | 'expectDenied'
      | 'admin'
      | 'run',
    readonly target: string = '',
    readonly value: string = '',
    readonly row: QaRow | null = null,
    readonly data: unknown = null,
  ) {}

  toJSON(): object {
    return {
      kind: this.kind,
      target: this.target,
      value: this.value,
      row: this.row && { table: this.row.table, op: this.row.op, via: this.row.via },
      data: this.data,
    };
  }
}

export class QaFeature {
  constructor(
    readonly id: string,
    readonly name: string,
    readonly who: 'visitor' | 'member' | 'admin',
    readonly path: string,
    readonly steps: readonly QaStep[],
    readonly responses: QaResponses = new QaResponses(),
  ) {}

  /** 기대한 쓰기들 */
  get rows(): readonly QaRow[] {
    return this.steps.flatMap((s) => (s.row ? [s.row] : []));
  }

  /** 거절을 기대하는가 (남의 줄 고치기 · 관리자 표에 직접 쓰기) */
  get denied(): boolean {
    return this.steps.some((s) => s.kind === 'expectDenied');
  }
}

// biome-ignore lint/complexity/noStaticOnlyClass: 기능 목록 파일의 읽기 규칙 한 곳
export class QaFeatures {
  static readonly FILE = 'qa/features.json';
  static readonly MAX = 30;
  private static readonly STEPS_MAX = 30;
  private static readonly TEXT_MAX = 300;
  private static readonly ID = /^[a-z0-9][a-z0-9_-]{0,39}$/;
  private static readonly WHO = ['visitor', 'member', 'admin'];
  private static readonly AS = ['A', 'B', 'visitor'];
  private static readonly OPS = ['insert', 'update', 'delete'];
  private static readonly VIA = /^(direct|admin|fn:[a-zA-Z][a-zA-Z0-9_]{0,39})$/;
  private static readonly NAME = /^[A-Za-z][A-Za-z0-9_]{0,39}$/;
  private static readonly HOST =
    /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
  private static readonly MODULE = /^[a-z][a-z0-9-]{0,39}\.[A-Za-z][A-Za-z0-9_]{0,39}$/;

  /**
   * 글을 읽어 기능들 · 일부러 지우는 파일(removed) · 문제들. 문제가 있으면 기능은 읽은 데까지.
   * needed: 기능이 꼭 있어야 하는가 (표나 함수를 선언한 앱). 아니면 파일이 없어도 된다
   */
  static parse(
    text: string | null,
    needed = true,
  ): { features: QaFeature[]; removed: string[]; problems: string[] } {
    const file = QaFeatures.FILE;
    const none = { features: [], removed: [] };
    if (text === null)
      return { ...none, problems: needed ? [`${file}이 없어요 (앱의 기능 목록)`] : [] };
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return { ...none, problems: [`${file}이 JSON이 아니에요`] };
    }
    const removed = QaFeatures.removedOf((raw as { removed?: unknown } | null)?.removed);
    const list = (raw as { features?: unknown } | null)?.features ?? [];
    if (!Array.isArray(list) || (needed && list.length === 0))
      return {
        features: [],
        removed,
        problems: [`${file}에 기능(features)이 하나 이상 있어야 해요`],
      };
    const problems: string[] = [];
    if (list.length > QaFeatures.MAX)
      problems.push(`기능은 ${QaFeatures.MAX}개까지예요 (${list.length}개)`);
    const features: QaFeature[] = [];
    const ids = new Set<string>();
    for (const [i, item] of list.slice(0, QaFeatures.MAX).entries()) {
      const at = `기능 ${i + 1}`;
      const f = (item ?? {}) as Record<string, unknown>;
      const id = String(f.id ?? '');
      if (!QaFeatures.ID.test(id) || ids.has(id)) {
        problems.push(`${at}: id는 겹치지 않는 영문 소문자 · 숫자 · _ · - (40자까지)`);
        continue;
      }
      ids.add(id);
      const name = QaFeatures.short(f.name);
      const who = String(f.who ?? 'visitor');
      const path = typeof f.path === 'string' ? f.path.replace(/^\/+/, '') : '';
      if (name === '') problems.push(`${id}: 이름(name)이 없어요`);
      if (!QaFeatures.WHO.includes(who)) problems.push(`${id}: who는 visitor · member · admin`);
      if (/^[a-z]+:|\.\./i.test(path)) problems.push(`${id}: path는 앱 안의 상대 경로예요`);
      const steps = QaFeatures.stepsOf(id, f.steps, problems);
      if (who === 'admin') QaFeatures.adminScreen(id, steps, problems);
      const responses = QaFeatures.responsesOf(id, f.responses, problems);
      features.push(new QaFeature(id, name, who as QaFeature['who'], path, steps, responses));
    }
    return { features, removed, problems };
  }

  /**
   * 관리자는 앱 화면에서 누르지 않는다 (콘솔 · 시험 호출로 일한다, 앱 화면에 관리자 로그인이 없다):
   * 관리자 기능에서 click · fill은 as로 회원 · 방문자로 바꾼 뒤에만. 실제로 할 수 없는 길을 통과시키지 않는다
   */
  private static adminScreen(id: string, steps: readonly QaStep[], problems: string[]): void {
    for (const step of steps) {
      if (step.kind === 'as') return;
      if (step.kind === 'click' || step.kind === 'fill') {
        problems.push(
          `${id}: 관리자는 앱 화면에서 누르지 않아요. 관리자의 일은 admin 순서로, 화면은 as로 사람을 바꾼 뒤에`,
        );
        return;
      }
    }
  }

  private static responsesOf(id: string, raw: unknown, problems: string[]): QaResponses {
    if (raw === undefined || raw === null) return new QaResponses();
    const r = QaFeatures.record(raw);
    const outbound: Record<string, { status: number; body: unknown }> = {};
    for (const [host, answer] of Object.entries(QaFeatures.record(r.outbound))) {
      const a = QaFeatures.record(answer);
      const status = a.status === undefined ? 200 : Number(a.status);
      if (!QaFeatures.HOST.test(host) || !Number.isInteger(status) || status < 100 || status > 599)
        problems.push(`${id}: responses.outbound는 { "호스트": { "status": 200, "body": … } }`);
      else outbound[host] = { status, body: a.body === undefined ? {} : a.body };
    }
    const modules: Record<string, unknown> = {};
    for (const [key, answer] of Object.entries(QaFeatures.record(r.modules))) {
      if (!QaFeatures.MODULE.test(key))
        problems.push(`${id}: responses.modules의 열쇠는 "플러그인.동작" (예: email.subscribe)`);
      else modules[key] = answer;
    }
    const map = QaFeatures.record(r.map);
    const missing = map.missing === undefined ? [] : map.missing;
    if (!Array.isArray(missing) || missing.some((n) => typeof n !== 'string'))
      problems.push(`${id}: responses.map.missing은 위치를 찾지 못할 장소 이름 목록 (["이름", …])`);
    const names = Array.isArray(missing)
      ? missing.filter((n): n is string => typeof n === 'string').slice(0, 100)
      : [];
    return new QaResponses(outbound, modules, names);
  }

  private static record(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }

  /** 이번 버전에서 일부러 지우는 파일 이름들 (app.zip에 넣지 않은 것) */
  private static removedOf(raw: unknown): string[] {
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((n): n is string => typeof n === 'string')
      .map((n) => n.replace(/^\/+/, ''))
      .slice(0, 500);
  }

  private static stepsOf(id: string, raw: unknown, problems: string[]): QaStep[] {
    if (!Array.isArray(raw) || raw.length === 0) {
      problems.push(`${id}: 순서(steps)가 하나 이상 있어야 해요`);
      return [];
    }
    const steps: QaStep[] = [];
    for (const s of raw.slice(0, QaFeatures.STEPS_MAX)) {
      const step = (s ?? {}) as Record<string, unknown>;
      if (typeof step.click === 'string')
        steps.push(new QaStep('click', QaFeatures.short(step.click)));
      else if (typeof step.fill === 'string')
        steps.push(new QaStep('fill', QaFeatures.short(step.fill), QaFeatures.short(step.value)));
      else if (typeof step.as === 'string' && QaFeatures.AS.includes(step.as))
        steps.push(new QaStep('as', step.as));
      else if (typeof step.expect === 'string')
        steps.push(new QaStep('expect', QaFeatures.short(step.expect)));
      else if (step.expectDenied === true) steps.push(new QaStep('expectDenied'));
      else if (typeof step.admin === 'string') {
        const made = QaFeatures.adminStep(step);
        if (made) steps.push(made);
        else
          problems.push(
            `${id}: admin은 { admin: insert, table, values } · { admin: delete, table, where } · { admin: call, fn, input }`,
          );
      } else if (typeof step.run === 'string') {
        if (
          !QaFeatures.NAME.test(step.run) ||
          !['schedule', 'webhook'].includes(String(step.trigger))
        )
          problems.push(`${id}: run은 { run: <함수>, trigger: schedule · webhook, input? }`);
        else
          steps.push(new QaStep('run', String(step.trigger), step.run, null, step.input ?? null));
      } else if (step.expectRow && typeof step.expectRow === 'object') {
        const r = step.expectRow as Record<string, unknown>;
        const via = String(r.via ?? 'direct');
        if (
          typeof r.table !== 'string' ||
          !QaFeatures.OPS.includes(String(r.op)) ||
          !QaFeatures.VIA.test(via)
        )
          problems.push(
            `${id}: expectRow는 { table, op: insert · update · delete, via: direct · fn:<함수> }`,
          );
        else
          steps.push(new QaStep('expectRow', '', '', new QaRow(r.table, r.op as QaRow['op'], via)));
      } else
        problems.push(
          `${id}: 모르는 순서예요 (click · fill · as · expect · expectRow · expectDenied · admin · run)`,
        );
    }
    return steps;
  }

  /** 관리자의 콘솔 일 하나 (앱 관리 › 데이터의 넣기 · 지우기, 함수의 시험 호출). 모양이 틀리면 null */
  private static adminStep(step: Record<string, unknown>): QaStep | null {
    const op = step.admin;
    if ((op === 'insert' || op === 'delete') && typeof step.table === 'string') {
      const data = QaFeatures.record(op === 'insert' ? step.values : step.where);
      return Object.keys(data).length > 0 ? new QaStep('admin', op, step.table, null, data) : null;
    }
    if (op === 'call' && typeof step.fn === 'string' && QaFeatures.NAME.test(step.fn))
      return new QaStep('admin', 'call', step.fn, null, step.input ?? null);
    return null;
  }

  private static short(value: unknown): string {
    return typeof value === 'string' ? value.trim().slice(0, QaFeatures.TEXT_MAX) : '';
  }
}
