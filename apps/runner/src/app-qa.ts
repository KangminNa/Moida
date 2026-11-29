import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { AgentUser } from './agent-user';
import type { AppCodeBase } from './app-code-base';
import { AppManifestCheck } from './app-manifest-check';
import { RunEvent } from './progress';
import { QaApp } from './qa-app';
import { QaDriver, QaRun } from './qa-driver';
import { type QaFeature, QaFeatures } from './qa-features';
import { QaFiles } from './qa-files';
import { QaSite } from './qa-site';
import { QaFinding, QaStatic } from './qa-static';
import { QaStore } from './qa-store';
import { ShotBrowser } from './shot-browser';
import type { ShotBundle } from './shot-bundle';
import { StageCheck } from './stage-check';

// 앱 QA (2026-11-29, 사용자: "기능 목록은 뭔지 · 데이터를 넣었는지 · 함수로 넣었는지 · 기능은 동작하는지", docs/스토어.md 16장).
// 앱 코드를 고친 만들기 일의 마지막 검사. AI 없이 러너가 한다:
//   1. 바뀐 파일: 앞 버전과 견주어 추가 · 바뀜 · 삭제, 적지 않고 사라지는 파일은 떨어뜨린다 (QaFiles)
//   2. 기능 목록: qa/features.json (표나 함수를 선언한 앱은 꼭)
//   3. 데이터 길: 화면이 쓰는 표 · 함수를 선언 · 기능과 맞춘다 (QaStatic)
//   4. 동작: 규칙을 따르는 메모리 데이터(QaStore) · QA 사이트(QaSite)로 기능마다 눌러 본다 (QaDriver). Chromium이 없으면 "실행 못 함"
// 떨어지면 JobRun이 같은 길로 AI에게 한 번 더 맡기고, 그래도 떨어지면 MakeStage가 버전을 만들지 않는다.
// 결과(report)는 submit_result의 result.qa로 가서 그 버전에 남는다 (앱 관리 › QA)
export class AppQa {
  static readonly NAME = '앱 QA';
  static readonly DIR = '.moida/qa';
  private static readonly SHOWN = 12;
  private static readonly RUNTIME = resolve(__dirname, '../../functions/runtime');
  /** 마지막으로 본 결과 (submit_result의 result.qa) */
  report: object | null = null;

  constructor(
    private readonly agent: AgentUser,
    private readonly room: { workDir: string; env(): Record<string, string> },
  ) {}

  async check(
    base: AppCodeBase,
    bundle: ShotBundle,
    packed: boolean,
    signal: AbortSignal,
    note: (event: RunEvent) => void,
  ): Promise<StageCheck> {
    const manifest = AppManifestCheck.pick(
      [...bundle.files.keys()].map((name) => ({ name })),
    )?.name;
    const app = QaApp.of(manifest ? (bundle.files.get(manifest)?.toString('utf8') ?? null) : null);
    const text = bundle.files.get(QaFeatures.FILE)?.toString('utf8') ?? null;
    const { features, removed, problems } = QaFeatures.parse(text, app.hasData);
    const files = QaFiles.of(base.files, bundle.files, bundle.known, packed, removed);
    const findings: QaFinding[] = [];
    const error = (t: string) => findings.push(new QaFinding('error', t));
    for (const p of problems) error(p);
    if (files.problem) error(files.problem);
    if (app.hasData) findings.push(...QaStatic.check(app, features, bundle.files));
    const runs =
      app.hasData && features.length > 0 && problems.length === 0
        ? await this.runAll(app, features, bundle, signal, note)
        : features.map((f) => new QaRun(f.id, 'untested', '기능 목록이 틀려 누르지 않았어요'));
    return this.finish(app, features, runs, files, findings);
  }

  private async runAll(
    app: QaApp,
    features: readonly QaFeature[],
    bundle: ShotBundle,
    signal: AbortSignal,
    note: (event: RunEvent) => void,
  ): Promise<readonly QaRun[]> {
    const chromium = AppQa.chromium();
    const playwright = await ShotBrowser.playwright();
    if (chromium === null || playwright === null) {
      note(
        new RunEvent(RunEvent.READ, '이 러너에 Chromium이 없어 앱 QA의 기능을 누르지 않았어요', 0),
      );
      return features.map(
        (f) => new QaRun(f.id, 'untested', '실행 못 함 (이 러너에 Chromium 없음)'),
      );
    }
    const site = new QaSite(app, new QaStore(app), bundle.files, bundle.known, AppQa.runtime());
    await site.open();
    try {
      const out = join(this.room.workDir, AppQa.DIR);
      const driver = new QaDriver(this.agent, chromium, playwright, AppQa.deno());
      const runs = await driver.run(site.origin, site.key, features, out, this.room, signal);
      if (typeof runs === 'string') {
        note(new RunEvent(RunEvent.ERROR, `앱 QA를 돌리지 못했어요: ${runs}`, 0));
        return features.map((f) => new QaRun(f.id, 'untested', `실행 못 함: ${runs}`));
      }
      note(new RunEvent(RunEvent.RESULT, `앱 QA: 기능 ${runs.length}개를 눌러 봤어요`, 0));
      return runs;
    } finally {
      await site.close();
    }
  }

  private finish(
    app: QaApp,
    features: readonly QaFeature[],
    runs: readonly QaRun[],
    files: QaFiles,
    findings: readonly QaFinding[],
  ): StageCheck {
    const byId = new Map(runs.map((r) => [r.id, r]));
    const rows = features.map((f) => {
      const run = byId.get(f.id) ?? new QaRun(f.id, 'untested', '누르지 않았어요');
      const result = run.result === 'passed' && f.denied ? 'denied_ok' : run.result;
      return {
        id: f.id,
        name: f.name,
        who: f.who,
        data: AppQa.dataOf(f),
        result,
        detail: run.detail,
        stubbed: run.stubbed,
      };
    });
    const errors = findings.filter((x) => x.level === 'error');
    const failed = rows.filter((r) => r.result === 'failed');
    const passed = rows.filter((r) => r.result === 'passed' || r.result === 'denied_ok').length;
    const ok = errors.length === 0 && failed.length === 0;
    const status = !ok
      ? 'failed'
      : rows.some((r) => r.result === 'untested')
        ? 'partial'
        : 'passed';
    const stubbed = rows.filter((r) => r.result !== 'failed' && r.stubbed.length > 0).length;
    const summary =
      (rows.length > 0 ? `기능 ${passed}/${rows.length} 통과` : '기능 목록 없음') +
      (stubbed > 0 ? ` (${stubbed}개는 바깥 연동을 테스트용 응답으로)` : '');
    const afterDeploy = AppQa.afterDeploy(app, rows);
    this.report = {
      status,
      summary,
      features: rows,
      afterDeploy,
      files: { summary: files.summary, ...files.toJSON() },
      findings: findings.slice(0, 50),
      tables: [...app.tables.values()].map((t) => ({ name: t.name, read: t.read, write: t.write })),
    };
    const lines = [
      `앱 QA (${summary} · ${files.summary}). 고칠 것:`,
      ...errors.map((e) => `- ${e.text}`),
      ...failed.map(
        (r) => `- 기능 ${r.id} (${r.name}): ${r.detail} (그림: ${AppQa.DIR}/qa-${r.id}.png)`,
      ),
    ];
    const shown = lines.slice(0, AppQa.SHOWN + 1).join('\n');
    const after = afterDeploy.length > 0 ? ` · 배포 뒤 확인할 것 ${afterDeploy.length}개` : '';
    return StageCheck.seen(
      AppQa.NAME,
      ok,
      ok ? `${summary} · ${files.summary}${after}` : `문제 ${errors.length + failed.length}개`,
      shown,
    );
  }

  /**
   * 배포 뒤 확인할 것: 테스트용 응답 · 값으로 대신해 QA가 알 수 없는 것 (실제 응답 · 키 · 발송 · 지도 표시).
   * 떨어진 것이 아니라 대표가 답에 적어 둘 일이다 (서버의 전달 전 검토가 QA 단계에 싣는다)
   */
  private static afterDeploy(
    app: QaApp,
    rows: readonly { result: string; stubbed: readonly string[] }[],
  ): string[] {
    const used = new Set(rows.filter((r) => r.result !== 'failed').flatMap((r) => r.stubbed));
    const out: string[] = [];
    for (const label of used) {
      if (label.startsWith('outbound '))
        out.push(`${label.slice(9)}의 실제 응답 (QA는 테스트용 응답)`);
      else if (label.startsWith('모듈 '))
        out.push(`${label}: 플러그인을 켜고 설정한 뒤 실제 동작 (QA는 테스트용 응답)`);
      else if (label === '지도')
        out.push('지도: 관리자가 고른 지도 회사 · 키로 실제 표시 (QA는 테스트용 응답)');
      else out.push(`${label}: 실제 동작 (QA는 테스트용 응답)`);
    }
    for (const name of app.secrets)
      out.push(`비밀값 ${name}: 앱 관리 › 함수에서 넣은 실제 값 (QA는 테스트용 값)`);
    return out.slice(0, 20);
  }

  /** 기능의 데이터 길: 기대한 쓰기들 ("reviews 직접 쓰기 · openPost 함수 (points 쓰기)") */
  private static dataOf(feature: QaFeature): string {
    return feature.rows.map((r) => r.label).join(' · ');
  }

  /** QA에 쓸 Chromium: MOIDA_QA_CHROMIUM(off면 누르지 않음), 없으면 결과 화면 찍기와 같은 것 */
  static chromium(env: NodeJS.ProcessEnv = process.env): string | null {
    const named = env.MOIDA_QA_CHROMIUM?.trim();
    if (named === 'off') return null;
    if (named) return existsSync(named) ? named : null;
    return ShotBrowser.chromium(env);
  }

  /** 앱 함수를 돌릴 Deno: MOIDA_QA_DENO(off면 돌리지 않음), 없으면 흔한 자리 */
  static deno(env: NodeJS.ProcessEnv = process.env): string | null {
    const named = env.MOIDA_QA_DENO?.trim();
    if (named === 'off') return null;
    if (named) return existsSync(named) ? named : null;
    const home = env.HOME ?? '';
    return (
      ['/usr/local/bin/deno', '/usr/bin/deno', join(home, '.deno/bin/deno')].find((p) =>
        existsSync(p),
      ) ?? null
    );
  }

  /** 함수 칸의 run.js · sdk.js (러너 옆의 apps/functions/runtime). 없으면 null: 함수를 돌리지 못한다 */
  private static runtime(): { run: string; sdk: string } | null {
    try {
      return {
        run: readFileSync(join(AppQa.RUNTIME, 'run.js'), 'utf8'),
        sdk: readFileSync(join(AppQa.RUNTIME, 'sdk.js'), 'utf8'),
      };
    } catch {
      return null;
    }
  }
}
