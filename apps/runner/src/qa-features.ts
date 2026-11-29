// 앱 QA의 기능 목록 (2026-11-29, docs/스토어.md 16장). 앱 코드를 만든 일꾼이 묶음의 qa/features.json에 적는다:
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

  /** 화면에 보일 데이터 길 ("reviews 직접 쓰기" · "openPost 함수") */
  get label(): string {
    const op = { insert: '쓰기', update: '고치기', delete: '지우기' }[this.op];
    return this.fn === null ? `${this.table} 직접 ${op}` : `${this.fn} 함수 (${this.table} ${op})`;
  }
}

/** 순서 하나. click: 누를 것(css나 보이는 글자), fill: 칸(css)과 값, as: 바꿀 사람, expect: 보일 글자 */
export class QaStep {
  constructor(
    readonly kind: 'click' | 'fill' | 'as' | 'expect' | 'expectRow' | 'expectDenied',
    readonly target: string = '',
    readonly value: string = '',
    readonly row: QaRow | null = null,
  ) {}

  toJSON(): object {
    return {
      kind: this.kind,
      target: this.target,
      value: this.value,
      row: this.row && { table: this.row.table, op: this.row.op, via: this.row.via },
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
  private static readonly VIA = /^(direct|fn:[a-zA-Z][a-zA-Z0-9_]{0,39})$/;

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
      features.push(new QaFeature(id, name, who as QaFeature['who'], path, steps));
    }
    return { features, removed, problems };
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
      else if (step.expectRow && typeof step.expectRow === 'object') {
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
          `${id}: 모르는 순서예요 (click · fill · as · expect · expectRow · expectDenied)`,
        );
    }
    return steps;
  }

  private static short(value: unknown): string {
    return typeof value === 'string' ? value.trim().slice(0, QaFeatures.TEXT_MAX) : '';
  }
}
