import type { QaApp } from './qa-app';
import type { QaFeature } from './qa-features';

/** 찾은 것 하나. error는 QA를 떨어뜨리고, warn은 결과에 적기만 한다 */
export class QaFinding {
  constructor(
    readonly level: 'error' | 'warn',
    readonly text: string,
  ) {}

  toJSON(): object {
    return { level: this.level, text: this.text };
  }
}

// 앱 QA의 코드 읽기 (2026-11-29, docs/스토어.md 16장). AI 없이 묶음의 글만 본다:
//   화면 코드(HTML · JS, functions/ 밖)가 쓰는 표(moida.from) · 함수(moida.fn)를 선언 · 기능 목록과 맞춘다.
//   관리자 전용 표(write: admin)에 화면이 바로 쓰면 오류 (앱 함수 as: "app"으로), 기능 목록이 모르는 표 · 함수도 오류.
//   선언했지만 쓰지 않는 표 · 함수, 기능이 덮지 않는 표 · 함수, 거절을 확인하지 않는 보호된 표는 경고
// biome-ignore lint/complexity/noStaticOnlyClass: 코드 읽기 규칙 한 곳
export class QaStatic {
  private static readonly SCREEN = /\.(html?|m?js)$/i;
  private static readonly FROM =
    /moida\s*\.\s*(?:db\s*\.\s*)?from\(\s*['"`]([A-Za-z0-9_]+)['"`]\s*\)((?:\s*\.\s*\w+\([^)]*\))*)/g;
  private static readonly WRITE = /\.\s*(insert|update|delete)\s*\(/;
  private static readonly FN = /moida\s*\.\s*fn\(\s*['"`]([A-Za-z0-9_]+)['"`]/g;

  /** 화면 코드가 쓰는 것: 읽는 표 · 쓰는 표 · 부르는 함수 */
  static usage(files: ReadonlyMap<string, Buffer>): {
    tables: Set<string>;
    writes: Set<string>;
    fns: Set<string>;
  } {
    const tables = new Set<string>();
    const writes = new Set<string>();
    const fns = new Set<string>();
    for (const [name, body] of files) {
      if (!QaStatic.SCREEN.test(name) || name.startsWith('functions/') || name.startsWith('qa/'))
        continue;
      const text = body.toString('utf8');
      for (const m of text.matchAll(QaStatic.FROM)) {
        const table = m[1] ?? '';
        tables.add(table);
        if (QaStatic.WRITE.test(m[2] ?? '')) writes.add(table);
      }
      for (const m of text.matchAll(QaStatic.FN)) fns.add(m[1] ?? '');
    }
    return { tables, writes, fns };
  }

  static check(
    app: QaApp,
    features: readonly QaFeature[],
    files: ReadonlyMap<string, Buffer>,
  ): QaFinding[] {
    const found: QaFinding[] = [];
    const error = (text: string) => found.push(new QaFinding('error', text));
    const warn = (text: string) => found.push(new QaFinding('warn', text));
    const used = QaStatic.usage(files);
    const fnCode = [...files.keys()].filter((n) => n.startsWith('functions/'));
    const fnText = fnCode.map((n) => files.get(n)?.toString('utf8') ?? '').join('\n');
    for (const t of used.tables)
      if (!app.tables.has(t)) error(`화면이 선언하지 않은 표 ${t}를 써요 (moida.json의 tables)`);
    for (const t of used.writes)
      if (app.tables.get(t)?.adminOnly)
        error(
          `화면이 관리자 전용 표 ${t}(write: admin)에 바로 써요: 앱 함수(call: member, as: app)로 쓰게 바꿔요`,
        );
    for (const f of used.fns)
      if (!app.functions.has(f))
        error(`화면이 선언하지 않은 함수 ${f}를 불러요 (moida.json의 functions)`);
    const covered = new Set<string>();
    const coveredFns = new Set<string>();
    for (const feature of features)
      for (const step of feature.steps) {
        if (step.kind === 'admin' && step.target !== 'call' && !app.tables.has(step.value))
          error(`${feature.id}: 관리자가 쓰는 표 ${step.value}를 선언하지 않았어요`);
        const fn = step.kind === 'run' || (step.kind === 'admin' && step.target === 'call');
        const spec = fn ? app.functions.get(step.value) : undefined;
        if (fn && spec === undefined) error(`${feature.id}: 선언하지 않은 함수 ${step.value}`);
        else if (step.kind === 'run' && step.target === 'schedule' && !spec?.schedule)
          error(`${feature.id}: 함수 ${step.value}에 schedule이 없어요`);
        else if (step.kind === 'run' && step.target === 'webhook' && !spec?.webhook)
          error(`${feature.id}: 함수 ${step.value}는 webhook: true가 아니에요`);
      }
    for (const feature of features)
      for (const row of feature.rows) {
        if (!app.tables.has(row.table)) error(`${feature.id}: 선언하지 않은 표 ${row.table}`);
        covered.add(row.table);
        const fn = row.fn;
        if (fn !== null) {
          coveredFns.add(fn);
          const spec = app.functions.get(fn);
          // 화면에서 부르는 함수는 부른 회원으로 돈다: 관리자 전용 표에 쓰려면 as: "app" (스케줄 · 이벤트 함수는 늘 앱으로)
          if (spec === undefined) error(`${feature.id}: 선언하지 않은 함수 ${fn}`);
          else if (app.tables.get(row.table)?.adminOnly && spec.call !== 'false' && !spec.asApp)
            error(
              `${feature.id}: 함수 ${fn}은 as: "app"이 아니라 관리자 전용 표 ${row.table}에 쓰지 못해요`,
            );
        }
      }
    for (const t of app.tables.values()) {
      const inCode = used.tables.has(t.name) || new RegExp(`['"\`]${t.name}['"\`]`).test(fnText);
      if (!inCode) warn(`선언했지만 화면 · 함수가 쓰지 않는 표: ${t.name}`);
      else if (!covered.has(t.name)) warn(`기능 목록에 쓰기 확인(expectRow)이 없는 표: ${t.name}`);
      if (t.guarded && !features.some((f) => f.denied))
        warn(
          `보호된 표 ${t.name}(read ${t.read} · write ${t.write})의 거절을 확인하는 기능(expectDenied)이 없어요`,
        );
    }
    const ran = new Set(
      features.flatMap((f) =>
        f.steps.filter((s) => s.kind === 'run' || s.kind === 'admin').map((s) => s.value),
      ),
    );
    for (const f of app.functions.values()) {
      if (f.call !== 'false' && !used.fns.has(f.name))
        warn(`화면에서 부를 수 있지만 부르지 않는 함수: ${f.name}`);
      if (!coveredFns.has(f.name) && !ran.has(f.name) && f.on.length === 0)
        warn(`기능 목록이 확인하지 않는 함수: ${f.name}`);
    }
    return found;
  }
}
