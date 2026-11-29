// 앱 QA가 보는 선언 (2026-11-29, docs/스토어.md 16장): moida.json의 표 · 함수. 모양 검사는 AppManifestCheck가 먼저 했다
// (여기서는 읽을 수 있는 것만 읽는다). 규칙은 서버(community AppTableRepository · AppFunctionSet)와 같은 뜻이다.

/** 선언한 표 하나: 칸 → 타입, 읽기 · 쓰기 규칙 */
export class QaTable {
  constructor(
    readonly name: string,
    readonly columns: Readonly<Record<string, string>>,
    /** anyone · member · owner · admin */
    readonly read: string,
    /** member(넣기만) · owner(넣기 + 내 줄 고치기 · 지우기) · admin(회원은 못 씀) */
    readonly write: string,
  ) {}

  /** 회원이 직접 쓰면 안 되는 표 (관리자 · 앱 함수만) */
  get adminOnly(): boolean {
    return this.write === 'admin';
  }

  /** 거절을 확인할 만한 표 (남의 줄 · 관리자 표) */
  get guarded(): boolean {
    return this.write !== 'member' || this.read === 'owner' || this.read === 'admin';
  }
}

/** 선언한 함수 하나: 화면에서 누가 부르는지(call), 앱 권한으로 도는지(as), 다른 계기(스케줄 · 웹훅 · 표 이벤트) */
export class QaFunction {
  constructor(
    readonly name: string,
    /** visitor · member · admin · false */
    readonly call: string,
    readonly asApp: boolean,
    readonly schedule = false,
    readonly webhook = false,
    /** 듣는 앱 데이터 이벤트 ("<표>.insert" · "<표>.update") */
    readonly on: readonly string[] = [],
  ) {}
}

export class QaApp {
  private constructor(
    readonly tables: ReadonlyMap<string, QaTable>,
    readonly functions: ReadonlyMap<string, QaFunction>,
    /** 함수가 나갈 수 있는 호스트 (outbound) */
    readonly outbound: ReadonlySet<string> = new Set(),
    /** 붙인 모듈 (플러그인 이름, modules) */
    readonly modules: ReadonlySet<string> = new Set(),
    /** 비밀의 이름 (secrets, 값은 QA에 없다) */
    readonly secrets: readonly string[] = [],
  ) {}

  /** 이 표 · 바뀜을 듣는 함수들 (회원의 직접 쓰기에서만 난다) */
  listening(table: string, op: string): string[] {
    const event = `${table}.${op}`;
    return [...this.functions.values()].filter((f) => f.on.includes(event)).map((f) => f.name);
  }

  /** QA할 것이 있는가 (표나 함수를 선언한 앱만) */
  get hasData(): boolean {
    return this.tables.size > 0 || this.functions.size > 0;
  }

  /** moida.json의 글에서. 읽지 못하면 빈 앱 */
  static of(text: string | null): QaApp {
    let raw: Record<string, unknown> = {};
    try {
      const parsed = text === null ? {} : JSON.parse(text);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) raw = parsed;
    } catch {}
    const tables = new Map<string, QaTable>();
    for (const [name, t] of Object.entries(QaApp.record(raw.tables))) {
      const spec = QaApp.record(t);
      const columns: Record<string, string> = {};
      for (const [c, type] of Object.entries(QaApp.record(spec.columns)))
        if (typeof type === 'string') columns[c] = type;
      tables.set(
        name,
        new QaTable(name, columns, String(spec.read ?? 'admin'), String(spec.write ?? 'admin')),
      );
    }
    const functions = new Map<string, QaFunction>();
    for (const [name, f] of Object.entries(QaApp.record(raw.functions))) {
      const spec = QaApp.record(f);
      const call = spec.call === false ? 'false' : String(spec.call ?? 'member');
      const on = Array.isArray(spec.on) ? spec.on.filter((e) => typeof e === 'string') : [];
      functions.set(
        name,
        new QaFunction(
          name,
          call,
          spec.as === 'app',
          spec.schedule !== null && typeof spec.schedule === 'object',
          spec.webhook === true,
          on,
        ),
      );
    }
    return new QaApp(
      tables,
      functions,
      new Set(QaApp.names(raw.outbound)),
      new Set(QaApp.names(raw.modules)),
      QaApp.names(raw.secrets),
    );
  }

  private static names(value: unknown): string[] {
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
  }

  private static record(value: unknown): Record<string, unknown> {
    return value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }
}
